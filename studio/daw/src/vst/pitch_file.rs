//! 大型 Pitch 狀態和 PCM 一樣放在工程內。每個版本只寫一次，復原、快照和凍結只複製參照。
use super::*;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct PitchFile {
    name: String,
    size: u64,
    checksum: u64,
    #[serde(skip)]
    dir: PathBuf,
}
// 固定格式的檔案完整性檢查。只供偵測複製或磁碟損壞。
fn checksum(data: &[u8]) -> u64 {
    let mut value = 0xcbf29ce484222325u64;
    for chunk in data.chunks_exact(8) {
        value = (value ^ u64::from_le_bytes(chunk.try_into().unwrap())).wrapping_mul(0x100000001b3);
    }
    for x in data.chunks_exact(8).remainder() {
        value = (value ^ *x as u64).wrapping_mul(0x100000001b3);
    }
    value
}
impl PitchFile {
    fn check(&self, dir: &Path) -> Res<()> {
        let id = self
            .name
            .strip_suffix(".pitch")
            .ok_or("Pitch 狀態路徑不符")?;
        if id.is_empty()
            || !id.bytes().all(|c| c.is_ascii_digit())
            || self.size > 512 * 1024 * 1024 + 28
        {
            return Err("Pitch 檔名或長度不符".into());
        }
        let path = dir.join(&self.name);
        let meta = fs::symlink_metadata(&path)
            .map_err(|e| format!("無法讀取 {}，請保留整個專案資料夾。{e}", path.display()))?;
        if !meta.is_file() || meta.len() != self.size {
            return Err("Pitch 狀態檔損壞".into());
        }
        Ok(())
    }
    pub(super) fn read(&self) -> Res<Vec<u8>> {
        self.check(&self.dir)?;
        let data = fs::read(self.dir.join(&self.name))?;
        if checksum(&data) != self.checksum {
            return Err("Pitch 狀態檔校驗失敗".into());
        }
        Ok(data)
    }
}
impl State {
    pub(super) fn externalize(&mut self, dir: &Path, previous: Option<PitchFile>) -> Res<()> {
        if self.uid != suite::PITCH_UID || self.blob.len() < 65536 {
            return Ok(());
        }
        let file = PitchFile {
            name: media::id().replace(".pcm", ".pitch"),
            dir: dir.into(),
            size: self.blob.len() as u64,
            checksum: checksum(&self.blob),
        };
        if let Some(old) =
            previous.filter(|p| p.dir == dir && p.size == file.size && p.checksum == file.checksum)
        {
            if old.read()? == self.blob {
                self.pitch_file = Some(old);
                self.blob = Vec::new();
                return Ok(());
            }
        }
        media::atomic(&dir.join(&file.name), &self.blob)?;
        file.check(dir)?;
        self.pitch_file = Some(file);
        self.blob = Vec::new();
        Ok(())
    }
}
pub fn bind_files(song: &mut Song, dir: &Path) -> Res<()> {
    for t in &mut song.tracks {
        for slot in
            t.fx.iter_mut()
                .chain(t.frozen.iter_mut().flat_map(|v| &mut v.1))
        {
            if let Effect::Vst(s) = &mut slot.effect {
                if let Some(f) = &mut s.pitch_file {
                    if s.uid != suite::PITCH_UID || !s.blob.is_empty() {
                        return Err("外掛參照不符".into());
                    }
                    f.check(dir)?;
                    f.dir = dir.into();
                }
            }
        }
    }
    Ok(())
}
pub fn ensure_files(song: &Song, dir: &Path) -> Res<()> {
    for t in &song.tracks {
        for slot in t.fx.iter().chain(t.frozen.iter().flat_map(|v| &v.1)) {
            if let Effect::Vst(s) = &slot.effect {
                if let Some(f) = &s.pitch_file {
                    if dir != f.dir && !dir.join(&f.name).exists() {
                        media::atomic(&dir.join(&f.name), &f.read()?)?;
                    }
                    f.check(dir)?;
                }
            }
        }
    }
    Ok(())
}
