use super::*;
use std::{
    fs::{File, OpenOptions},
    io::Write,
    os::windows::{fs::OpenOptionsExt, io::AsRawHandle},
    sync::Arc,
};
use windows_sys::Win32::{Foundation::CloseHandle, Storage::FileSystem::*, System::Memory::*};

pub struct Mapping {
    ptr: MEMORY_MAPPED_VIEW_ADDRESS,
    n: usize,
    _file: File,
}
// 唯讀檔案拒絕寫入與刪除共用。檢視的壽命涵蓋所有 Arc 使用者。
unsafe impl Send for Mapping {}
unsafe impl Sync for Mapping {}
impl Mapping {
    pub fn open(p: &Path) -> Res<Self> {
        let file = OpenOptions::new()
            .read(true)
            .share_mode(FILE_SHARE_READ)
            .open(p)?;
        let n = file.metadata()?.len() as usize / 8;
        if n == 0 || n > RATE * 86400 {
            return Err("音檔長度不符".into());
        }
        unsafe {
            let h = CreateFileMappingW(
                file.as_raw_handle(),
                std::ptr::null(),
                PAGE_READONLY,
                0,
                0,
                std::ptr::null(),
            );
            if h.is_null() {
                return Err(std::io::Error::last_os_error().into());
            }
            let ptr = MapViewOfFile(h, FILE_MAP_READ, 0, 0, 0);
            CloseHandle(h);
            if ptr.Value.is_null() {
                return Err("無法開啟音訊檢視".into());
            }
            Ok(Self {
                ptr,
                n,
                _file: file,
            })
        }
    }
}
impl std::ops::Deref for Mapping {
    type Target = [Frame];
    fn deref(&self) -> &[Frame] {
        unsafe { std::slice::from_raw_parts(self.ptr.Value.cast(), self.n) }
    }
}
impl Drop for Mapping {
    fn drop(&mut self) {
        unsafe {
            UnmapViewOfFile(self.ptr);
        }
    }
}
pub fn write(w: &mut impl Write, a: &[Frame]) -> Res<()> {
    // Windows x64 原生小端 f32，Frame 無填補位元。
    w.write_all(unsafe {
        std::slice::from_raw_parts(a.as_ptr().cast(), std::mem::size_of_val(a))
    })?;
    Ok(())
}
pub fn atomic(p: &Path, bytes: &[u8]) -> Res<()> {
    let tmp = p.with_extension(format!("{}.writing", id()));
    let mut f = File::create(&tmp)?;
    f.write_all(bytes)?;
    f.sync_all()?;
    drop(f);
    replace(&tmp, p)
}
pub fn replace(src: &Path, dst: &Path) -> Res<()> {
    if unsafe {
        MoveFileExW(
            wide(&src.to_string_lossy()).as_ptr(),
            wide(&dst.to_string_lossy()).as_ptr(),
            MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH,
        )
    } == 0
    {
        return Err(std::io::Error::last_os_error().into());
    }
    Ok(())
}
pub fn id() -> String {
    format!(
        "{}.pcm",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    )
}
pub fn save(dir: &Path, s: &Song) -> Res<()> {
    vst::ensure_files(s,dir)?;
    let main = dir.join("song.cook");
    let backup = dir.join("previous.cook.bak");
    #[cfg(test)] let stamp=std::time::Instant::now();
        let next = serde_json::to_vec(s)?;
        #[cfg(test)] crate::perf::log("serialize",stamp);
    if let Ok(old) = std::fs::read(&main) {
        if serde_json::from_slice::<Song>(&old).is_ok() {
            #[cfg(test)] let stamp=std::time::Instant::now();
        atomic(&backup, &old)?;
        #[cfg(test)] crate::perf::log("backup",stamp);
        }
    } else if !backup.exists() {
        atomic(&backup, &next)?
    }
    #[cfg(test)] let stamp=std::time::Instant::now();
    let result=atomic(&main, &next);
    #[cfg(test)] crate::perf::log("main",stamp);
    result
}
pub fn load(dir: &Path) -> Res<(Song, Pool)> {
    let path = dir.join("song.cook");
    let mut restore = false;
    let mut song: Song = match std::fs::read(&path)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
    {
        Some(song) => song,
        None => {
            let saved = std::fs::read(dir.join("previous.cook.bak"))
                .map_err(|_| "找不到有效的專案或備份")?;
            restore = true;
            serde_json::from_slice(&saved)?
        }
    };
    if song.version != 1 || song.tracks.len() < 3 || !(30..=300).contains(&song.bpm) {
        return Err("專案格式不符".into());
    }
    vst::bind_files(&mut song,dir)?;
    let mut pool = Pool::new();
    let valid = |f: &str| f.ends_with(".pcm") && f.trim_end_matches(".pcm").parse::<u128>().is_ok();
    for c in song.tracks.iter().flat_map(|t| {
        t.clips
            .iter()
            .chain(t.frozen.iter().flat_map(|f| f.0.iter()))
    }) {
        if !valid(&c.file) {
            return Err("音訊路徑不符".into());
        }
        if !pool.contains_key(&c.file) {
            pool.insert(
                c.file.clone(),
                Arc::new(Audio::new(Mapping::open(&dir.join(&c.file)).map_err(
                    |e| format!("無法讀取音檔 {}，請確認檔案在專案資料夾。{e}", c.file),
                )?)),
            );
        }
    }
    if restore {
        Graph::check(&song, &pool)?;
        if path.exists() {
            std::fs::copy(&path, dir.join(format!("{}.damaged", id())))?;
        }
        atomic(&path, &serde_json::to_vec(&song)?)?;
    }
    let journal = dir.join("record.json");
    if journal.exists() {
        let Ok((key, at)) = serde_json::from_slice::<(String, usize)>(&std::fs::read(&journal)?)
        else {
            std::fs::rename(&journal, dir.join(format!("{}.damaged-journal", id())))?;
            Graph::check(&song, &pool)?;
            return Ok((song, pool));
        };
        if !valid(&key) {
            return Err("錄音路徑不符".into());
        }
        let path = dir.join(&key);
        if !pool.contains_key(&key) {
            let size = path
                .metadata()
                .map_err(|e| format!("無法讀取中斷錄音 {key}，保留復原索引。{e}"))?
                .len();
            if size < 8 {
                // 強制關閉可能發生在第一幀寫入前。保留證據，但不要卡住下次錄音。
                std::fs::rename(&journal, dir.join(format!("{}.empty-journal", id())))?;
                return Err(format!("中斷錄音 {key} 未寫入完整樣本，請重新開啟原專案").into());
            }
            let a = Audio::new(Mapping::open(&path)?);
            song.add_take(key.clone(), a.samples.len(), at);
            pool.insert(key, Arc::new(a));
            Graph::check(&song, &pool)?;
            save(dir, &song)?;
        }
        std::fs::remove_file(journal)?;
    }
    Graph::check(&song, &pool)?;
    Ok((song, pool))
}
