use super::*;
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    fs,
    os::windows::process::CommandExt,
    process::Command,
    sync::{LazyLock, Mutex},
    time::{Duration, Instant},
};
use vst3_host::{
    audio::{BusAudioBuffers, BusDirection, MediaType},
    plugin::BlockTransport,
    Plugin, TransportPosition,
};
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct State {
    pub name: String,
    pub uid: String,
    pub blob: Vec<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pitch_file: Option<pitch_file::PitchFile>,
    pub params: Vec<(u32, String, f64)>,
    pub aux: bool,
}
mod editor;
mod tap;
mod pitch;
pub fn has_pitch_editor(id: u64) -> bool {
    matches!(pitch::lookup(id), Ok(Some(_)))
}
pub fn pitch_open(song: &Song) -> bool {
    song.tracks.iter().flat_map(|t| &t.fx).any(|s| {
        s.editor_id != 0
            && matches!(&s.effect,Effect::Vst(v) if v.uid==suite::PITCH_UID)
            && matches!(pitch::lookup(s.editor_id), Ok(Some(_)))
    })
}
mod pitch_file;
pub use pitch_file::{bind_files, ensure_files};
mod pitch_check;
#[cfg(test)]
mod continuity;
pub use editor::{editor_child, Editor};
pub use pitch_check::run as pitch_check;

#[derive(Clone)]
struct Scanned {
    file: PathBuf,
    version: u64,
}
impl Scanned {
    fn new(path: &Path) -> Res<Self> {
        use std::hash::{Hash, Hasher};
        let file = path.canonicalize()?;
        if !file
            .extension()
            .is_some_and(|x| x.eq_ignore_ascii_case("vst3"))
        {
            return Err("只接受 VST3".into());
        }
        // 只解析使用者指定的單一檔案或套件，更新時以實際載入的架構檔案為準。
        let binary = vst3_host::discovery::get_vst3_binary_path(&file)?;
        let mut h = std::collections::hash_map::DefaultHasher::new();
        file.hash(&mut h);
        binary.metadata()?.modified()?.hash(&mut h);
        if binary != file {
            binary.hash(&mut h);
        }
        Ok(Self {
            file,
            version: h.finish(),
        })
    }
    fn current(&self) -> bool {
        Self::new(&self.file).is_ok_and(|v| v.version == self.version)
    }
}
static PATHS: LazyLock<Mutex<BTreeMap<String, Scanned>>> = LazyLock::new(Default::default);
fn approved(v:&State)->Option<PathBuf>{approved_entry(v).map(|entry|entry.file)}
fn approved_entry(v: &State) -> Option<Scanned> {
    let entry = PATHS.lock().ok()?.get(&v.uid).cloned()?;
    entry.current().then_some(entry)
}
pub fn available(v: &State) -> bool {
    approved(v).is_some()
}

struct Scratch(PathBuf);
impl Scratch {
    fn new(root: &Path) -> Self {
        Self(root.join(format!("{}-{}.json", std::process::id(), media::id())))
    }
}
impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

fn wait_child(mut child: std::process::Child, limit: Duration, ready: Option<&Path>) -> Res<()> {
    let start = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => return Ok(()),
            Ok(Some(_)) => return Err("外掛子程序失敗".into()),
            Ok(None) if ready.is_some_and(Path::is_file) => {
                // 編輯器已完成開啟，讓使用者自行決定何時關閉。
                return if child.wait()?.success() {
                    Ok(())
                } else {
                    Err("編輯器異常結束".into())
                };
            }
            Ok(None) if start.elapsed() < limit => std::thread::sleep(Duration::from_millis(15)),
            _ => {
                child.kill()?;
                child.wait()?;
                return Err("外掛子程序逾時".into());
            }
        }
    }
}
fn collect_scan(
    child: std::process::Child,
    limit: Duration,
    out: &Path,
    block: &Path,
) -> Res<State> {
    let result = wait_child(child, limit, None).and_then(|_| -> Res<State> {
        let mut s: State = serde_json::from_slice(&fs::read(out)?)?;
        if s.uid.is_empty() {
            s.uid = s.name.clone();
        }
        if s.uid.is_empty() {
            return Err("缺少外掛識別碼".into());
        }
        Ok(s)
    });
    match result {
        Ok(s) => Ok(s),
        Err(e) => {
            media::atomic(block, e.to_string().as_bytes())?;
            Err(format!("{e}，已隔離這個版本").into())
        }
    }
}
pub fn scan(path: &Path, root: &Path) -> Res<State> {
    let entry = Scanned::new(path)?;
    let block = root.join(format!("skip-{:x}.txt", entry.version));
    if block.exists() {
        return Err("已隔離掃描失敗的版本，請更新外掛再試".into());
    }
    let out = Scratch::new(root);
    let mut command = Command::new(std::env::current_exe()?);
    #[cfg(not(test))]
    command.arg("--probe").arg(&entry.file).arg(&out.0);
    // cargo test 的入口是 Rust 測試執行器，透過獨立測試子程序呼叫同一個 probe。
    #[cfg(test)]
    command
        .args(["--exact", "vst::tests::scan_installed"])
        .env("COOK_TEST_PLUGIN", &entry.file)
        .env("COOK_TEST_OUT", &out.0);
    let child = command.creation_flags(0x08000000).spawn()?;
    let state = collect_scan(child, Duration::from_secs(12), &out.0, &block).inspect_err(|_| {
        PATHS
            .lock()
            .unwrap()
            .retain(|_, v| v.version != entry.version);
    })?;
    if !entry.current() {
        return Err("外掛檔案已更新，請重新掃描".into());
    }
    PATHS.lock().unwrap().insert(state.uid.clone(), entry);
    Ok(state)
}
#[cfg(test)]
pub fn fixture(name:&str)->Res<State>{
 let path=suite::path(name);let state=snapshot(&new_plugin(&path)?,false)?;
 PATHS.lock().unwrap().insert(state.uid.clone(),Scanned::new(&path)?);Ok(state)
}
fn new_plugin(path: &Path) -> Res<Plugin> {
    Ok(vst3_host::simple::load_plugin_with_settings(
        path,
        RATE as f64,
        BLOCK,
    )?)
}
fn snapshot(plugin: &Plugin, require_blob: bool) -> Res<State> {
    let info = plugin.info();
    let blob = match plugin.save_state() {
        Ok(bytes) => bytes,
        Err(e) if require_blob => return Err(e.into()),
        Err(_) => Vec::new(),
    };
    if require_blob && blob.is_empty() {
        return Err("無法儲存外掛狀態".into());
    }
    let params = plugin
        .get_parameters()?
        .into_iter()
        .filter(|p| !p.is_read_only && p.value.is_finite())
        .map(|p| (p.id, p.name, p.value.clamp(0., 1.)))
        .collect();
    Ok(State {
        name: info.name.clone(),
        uid: if info.uid.is_empty() {
            info.name.clone()
        } else {
            info.uid.clone()
        },
        blob,
        pitch_file: None,
        params,
        aux: plugin
            .audio_bus_layout()?
            .inputs
            .get(1)
            .is_some_and(|b| b.channel_count > 0),
    })
}
fn restore(path: &Path, s: &State) -> Res<Plugin> {
    let mut plugin = new_plugin(path)?;
    restore_state(&mut plugin,s)?;
    Ok(plugin)
}
fn restore_state(plugin:&mut Plugin,s:&State)->Res<()> {
    let info = plugin.info();
    let uid = if info.uid.is_empty() {
        &info.name
    } else {
        &info.uid
    };
    if uid != &s.uid {
        return Err("外掛識別碼不同，請重新指定".into());
    }
    if let Some(f) = &s.pitch_file {
        plugin.load_state(&f.read()?)?;
    } else if !s.blob.is_empty() {
        plugin.load_state(&s.blob)?;
    }
    let values: BTreeMap<_, _> = s.params.iter().map(|(id, _, v)| (*id, *v)).collect();
    for p in plugin.get_parameters()? {
        if let Some(&v) = values.get(&p.id) {
            if !p.is_read_only && (p.value - v).abs() > 1e-7 {
                plugin.set_parameter(p.id, v)?;
            }
        }
    }
    plugin.service_host_requests()?;
    Ok(())
}
pub fn probe(path: &Path, out: &Path) -> Res<()> {
    let mut plugin = new_plugin(path)?;
    let state = snapshot(&plugin, false)?;
    let mut buf = plugin.create_bus_audio_buffers(BLOCK)?;
    if buf.inputs.first().is_none_or(|b| b.channels.is_empty())
        || buf.outputs.first().is_none_or(|b| b.channels.is_empty())
    {
        return Err("只支援音訊效果".into());
    }
    plugin.start_processing()?;
    plugin.block_transport(stationary())?;
    plugin.process_bus_audio(&mut buf)?;
    plugin.stop_processing()?;
    fs::write(out, serde_json::to_vec(&state)?)?;
    Ok(())
}
#[derive(Clone, Copy, Default)]
pub struct Transport {
    pub recording: bool,
    pub cycle: Option<(usize, usize)>,
}
impl Transport {
    pub fn block(self, samples: i64, bpm: u32) -> BlockTransport {
        let tempo = bpm as f64;
        let beat = tempo / (60.0 * RATE as f64);
        BlockTransport {
            position: TransportPosition {
                samples,
                quarter_notes: samples as f64 * beat,
            },
            tempo,
            playing: true,
            recording: self.recording,
            cycle: self.cycle.map(|(a, b)| (a as f64 * beat, b as f64 * beat)),
        }
    }
}
// 掃描與視窗初始化均無所屬歌曲，使用新專案節拍與靜止位置。
fn stationary() -> BlockTransport {
    let mut clock = Transport::default().block(0, Song::default().bpm);
    clock.playing = false;
    clock
}
// 僅由單一 Live 的背景建圖執行緒持有。停播時隨執行緒釋放。
#[derive(Default)]
pub struct Spares(BTreeMap<(String,bool),Vec<Box<Host>>>);
impl Spares {
    pub fn put(&mut self,s:&State,side:bool,mut host:Box<Host>) {
        if suite::core_id(&s.uid).is_none() || host.failed || host.pitch.is_some() {return}
        host.attach(false);
        host.tap=None;
        host.stop();
        if !host.failed && host.plugin.stop_processing().is_ok(){
            self.0.entry((s.uid.clone(),side)).or_default().push(host);
        }
    }
    pub fn trim(&mut self,song:&Song) {
        self.0.retain(|(uid,side),items|{
            let count=song.tracks.iter().filter(|t|t.key.is_some()==*side)
                .flat_map(|t|&t.fx).filter(|f|matches!(&f.effect,Effect::Vst(v) if v.uid==*uid)).count();
            items.truncate(count);
            items.retain(|h|h.version.current());
            !items.is_empty()
        });
    }
}
pub struct Host {
    version: Scanned,
    tap: Option<std::sync::Arc<tap::Mapping>>,
    next: Option<BlockTransport>,
    pitch: Option<pitch::Shared>,
    attached: bool,
    plugin: Plugin,
    buf: BusAudioBuffers,
    pub latency: usize,
    pub failed: bool,
}
impl Host {
    pub fn open(s: &State, side: bool) -> Res<Option<Self>> {
        Self::acquire(s,side,&mut Spares::default())
    }
    pub fn acquire(s:&State,side:bool,spares:&mut Spares)->Res<Option<Self>> {
        #[cfg(test)] let opening=Instant::now();
        let Some(path) = approved_entry(s) else {
            return Ok(None);
        };
        #[cfg(test)] crate::perf::log(&format!("{} approved",s.name),opening);
        #[cfg(test)] let stamp=std::time::Instant::now();
        if !s.blob.is_empty() && s.pitch_file.is_none() {
            if let Some(mut h)=spares.0.get_mut(&(s.uid.clone(),side)).and_then(Vec::pop) {
                if h.version.version==path.version && h.restart(s).is_ok() {
                    #[cfg(test)] crate::perf::log("reused",opening);
                    return Ok(Some(*h));
                }
            }
        }
        let mut plugin = restore(&path.file, s)?;
        #[cfg(test)] crate::perf::log( &format!("{} restore",s.name),stamp);
        if s.aux {
            let layout = plugin.audio_bus_layout()?;
            if layout.inputs.get(1).is_some_and(|b| b.active != side) {
                plugin.set_bus_active(MediaType::Audio, BusDirection::Input, 1, side)?;
            }
        }
        plugin.service_host_requests()?;
        if suite::core_id(&s.uid).is_some() {
            // JUCE 在首次啟用時才依實際取樣率更新延遲。重做 setupProcessing，
            // 讓主機在排程 PDC 之前重新讀取 getLatencySamples。
            #[cfg(test)] let stamp=std::time::Instant::now();
            plugin.reconfigure(RATE as f64, BLOCK)?;
            #[cfg(test)] crate::perf::log( &format!("{} config",s.name),stamp);
            plugin.service_host_requests()?;
        }
        let buf = plugin.create_bus_audio_buffers(BLOCK)?;
        if buf
            .inputs
            .first()
            .is_none_or(|b| !b.active || b.channels.is_empty())
            || buf
                .outputs
                .first()
                .is_none_or(|b| !b.active || b.channels.is_empty())
        {
            return Err("沒有主音訊匯流排".into());
        }
        #[cfg(test)] let stamp=std::time::Instant::now();
        plugin.start_processing()?;
        let latency = plugin.latency_samples() as usize;
        #[cfg(test)] crate::perf::log( &format!("{} start",s.name),stamp);
        #[cfg(test)] crate::perf::log("open",opening);
        Ok(Some(Self {
            version:path,
            plugin,
            buf,
            latency,
            failed: false,
            next: None,
            pitch: None,
            tap: None,
            attached: false,
        }))
    }
    fn restart(&mut self,s:&State)->Res<()> {
        restore_state(&mut self.plugin,s)?;
        self.plugin.reconfigure(RATE as f64,BLOCK)?;
        self.plugin.service_host_requests()?;
        self.buf=self.plugin.create_bus_audio_buffers(BLOCK)?;
        self.plugin.start_processing()?;
        self.latency=self.plugin.latency_samples() as usize;
        Ok(())
    }
    pub fn bind(&mut self, id: u64) -> Res<()> {
        self.pitch = pitch::lookup(id)?;
        self.tap = tap::lookup(id);
        Ok(())
    }
    // 只在建圖後、開始播放前借出處理器，結束播放後歸還。
    // 視窗用 ControlLink，process 與自動化不需逐區塊取得外掛鎖。
    pub fn attach(&mut self, active: bool) {
        if self.tap.is_some() { self.attached=active; return; }
        if active == self.attached {
            return;
        }
        if let Some(p) = &self.pitch {
            match p.plugin.lock() {
                Ok(mut plugin) => {
                    std::mem::swap(&mut *plugin, &mut self.plugin);
                    self.attached = active;
                    self.next = None;
                }
                Err(_) => self.failed = true,
            }
        }
    }
    #[cfg(test)]
    pub fn actual_latency(&self) -> usize { self.plugin.latency_samples() as usize }
    // 視窗送出的預覽不可再經 tap 回送給正在拖曳的控制器。
    pub fn set_live(&mut self, id: u32, value: f64) {
        self.failed |= self.plugin.set_parameter_at(id, value, 0).is_err();
    }
    pub fn set(&mut self, index: u32, v: f32) {
        if self.attached { if let Some(t)=&self.tap { t.set(index,v); } }
        if self.plugin.set_parameter_at(index, v as f64, 0).is_err() {
            self.failed = true
        }
    }
    pub fn run(&mut self, out: &mut [Frame], key: &[Frame]) {
        let clock = self
            .next
            .unwrap_or_else(|| Transport::default().block(0, Song::default().bpm));
        self.run_at(out, key, clock);
    }
    pub fn stop(&mut self) {
        if let Some(mut clock) = self.next.take() {
            clock.playing = false;
            clock.recording = false;
            self.run_at(&mut [[0.; 2]], &[], clock);
        }
    }
    pub fn run_at(&mut self, out: &mut [Frame], key: &[Frame], clock: BlockTransport) {
        let n = out.len();
        if self.failed || n == 0 {
            return;
        }
        if n > BLOCK {
            self.failed = true;
            return;
        }
        if self.attached && clock.playing { if let Some(t)=&self.tap { t.push(out,if key.is_empty(){out}else{key}); } }
        self.buf.block_size = n;
        for bus in self
            .buf
            .inputs
            .iter_mut()
            .chain(self.buf.outputs.iter_mut())
        {
            for v in &mut bus.channels {
                v.resize(n, 0.);
                v.fill(0.)
            }
        }
        for (i, b) in self.buf.inputs.iter_mut().take(2).enumerate() {
            let src = if i == 0 { &*out } else { key };
            if !b.active {
                continue;
            }
            let mono = b.channels.len() == 1;
            for (k, v) in b.channels.iter_mut().take(2).enumerate() {
                for (dst, x) in v.iter_mut().zip(src) {
                    *dst = if mono { (x[0] + x[1]) * 0.5 } else { x[k] };
                }
            }
        }
        let plugin = &mut self.plugin;
        if !clock.playing && self.attached {
            if let Some(link) = &self.pitch {
                if plugin.set_parameter(link.capture, 0.).is_err() {
                    self.failed = true;
                    return;
                }
            }
        }
        if plugin
            .block_transport(clock)
            .and_then(|_| if self.pitch.is_some(){plugin.process_bus_unmetered(&mut self.buf)}else{plugin.process_detached(&mut self.buf)})
            .is_err()
        {
            self.failed = true;
            return;
        }
        if clock.playing {
            let mut next = clock;
            next.position.samples += n as i64;
            next.position.quarter_notes =
                next.position.samples as f64 * clock.tempo / (60. * RATE as f64);
            self.next = Some(next);
        }
        // 混音圖已依啟動時的延遲排程。外掛要求重建時停在本區塊，避免後續軌道錯位。
        let flags = plugin.take_restart_flags();
        if flags.reload_component() || flags.io_changed() || flags.latency_changed() {
            self.failed = true;
            return;
        }
        let data = &self.buf.outputs[0].channels;
        for j in 0..n {
            let v = [data[0][j], data.get(1).unwrap_or(&data[0])[j]];
            if !v[0].is_finite() || !v[1].is_finite() {
                self.failed = true;
                out.fill([0.; 2]);
                return;
            }
            out[j] = v;
        }
    }
}
impl Drop for Host {
    fn drop(&mut self) {
        self.stop();
        self.attach(false);
        let _ = self.plugin.stop_processing();
    }
}
pub fn verify(path: &Path, dst: &Path) -> Res<()> {
    let s = scan(path, dst)?;
    let editor = editor::check(path, &s)?;
    let mut a = Host::open(&s, true)?.ok_or("未載入")?;
    let mut b =
        Host::open(&serde_json::from_slice(&serde_json::to_vec(&s)?)?, true)?.ok_or("未還原")?;
    let mut reference = if s.aux { Host::open(&s, true)? } else { None };
    let mut silent_key_sum = 0.;
    let mut energy = 0.;
    let mut diff = 0.;
    // 延遲效果的預設可能是一秒全濕，測試訊號必須超過尾端。
    for i in 0..128 {
        let mut buf = [[0.; 2]; BLOCK];
        for (j, x) in buf.iter_mut().enumerate() {
            *x = [((i * BLOCK + j) as f32 * 0.8).sin() * 0.35; 2]
        }
        let mut copy = buf;
        let original = buf;
        let n = if i == 127 { 137 } else { BLOCK };
        a.run(&mut buf[..n], &original);
        b.run(&mut copy[..n], &original);
        if let Some(r) = &mut reference {
            let mut dry = original;
            r.run(&mut dry[..n], &[[0.; 2]; BLOCK][..n]);
            if r.failed {
                return Err("靜音側鏈對照處理失敗".into());
            }
            silent_key_sum += dry[..n].iter().map(|x| x[0].abs()).sum::<f32>();
        }
        if a.failed || b.failed {
            return Err("外掛處理失敗".into());
        }
        for j in 0..n {
            if !buf[j][0].is_finite() || (buf[j][0] - copy[j][0]).abs() > 1e-5 {
                return Err("外掛狀態不一致".into());
            }
            energy += buf[j][0].abs();
            diff += (original[j][0] - buf[j][0]).abs();
        }
    }
    if energy <= 0. {
        return Err("外掛沒有輸出".into());
    }
    if s.aux
        && (!silent_key_sum.is_finite()
            || silent_key_sum <= 0.
            || (energy - silent_key_sum).abs() < 1e-5)
    {
        return Err("側鏈對照沒有可量測差異".into());
    }
    a.stop();
    b.stop();
    if a.failed || b.failed {
        return Err("停止區塊失敗".into());
    }
    // 使用同一宿主額外驗證錄音、循環回跳及停止，用獨立實例隔離前面的音訊比較。
    let mut song = Song::default();
    song.bpm = 137;
    song.tracks[1].fx.push(Insert::on(Effect::Delay(97)));
    song.tracks[1].fx.push(Insert::on(Effect::Vst(s.clone())));
    let mut graph = Graph::new(&song, &Pool::new())?;
    graph.transport.recording = true;
    graph.render(0, &mut [[0.; 2]; 149]);
    graph.render(149, &mut [[0.; 2]; 71]);
    graph.stop();
    graph.transport = Transport {
        recording: false,
        cycle: Some((5000, 5400)),
    };
    graph.rewind(5000);
    graph.render(5097, &mut [[0.; 2]; 400]);
    graph.rewind(5000);
    graph.render(5097, &mut [[0.; 2]; 39]);
    graph.stop();
    if graph.plugin_error {
        return Err("外掛時間同步測試失敗".into());
    }
    let delta = if s.aux {
        20. * (energy / silent_key_sum).log10()
    } else {
        0.
    };
    fs::write(
        dst.join("plugin.txt"),
        format!(
            "{}　狀態 {} 位元組　參數 {}　輔助輸入 {}　延遲 {}　輸出絕對和 {}　與輸入差異 {}　相對靜音側鏈 {delta:.3} dB　{editor}",
            s.name,
            s.blob.len(),
            s.params.len(),
            s.aux,
            a.latency,
            energy,
            diff
        ),
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn scan_installed() -> Res<()> {
        if let (Some(file), Some(out)) = (
            std::env::var_os("COOK_TEST_PLUGIN"),
            std::env::var_os("COOK_TEST_OUT"),
        ) {
            probe(Path::new(&file), Path::new(&out))?;
        }
        Ok(())
    }
    #[test]
    fn probe_helper() {
        match std::env::var("COOK_PROBE_BEHAVIOR").as_deref() {
            Ok("stall") => std::thread::sleep(Duration::from_secs(8)),
            Ok("fail") => std::process::exit(2),
            _ => {}
        }
    }

    #[test]
    fn process_timeout_exit_and_invalid_result() -> Res<()> {
        // 直接啟動同一測試執行檔模擬子程序，完全不開啟任何外掛。
        let dir = std::env::temp_dir().join(format!("cook-scan-{}", media::id()));
        fs::create_dir(&dir)?;
        let out = dir.join("out.json");
        for (mode, expected) in [("stall", "逾時"), ("fail", "子程序失敗"), ("bad", "已隔離")]
        {
            let block = dir.join(format!("skip-{mode}.txt"));
            fs::write(&out, b"{")?;
            let child = Command::new(std::env::current_exe()?)
                .args(["--exact", "vst::tests::probe_helper"])
                .env("COOK_PROBE_BEHAVIOR", mode)
                .creation_flags(0x08000000)
                .spawn()?;
            let limit = if mode == "stall" {
                Duration::from_millis(80)
            } else {
                Duration::from_secs(5)
            };
            let error = collect_scan(child, limit, &out, &block)
                .unwrap_err()
                .to_string();
            assert!(error.contains(expected), "{error}");
            assert!(block.is_file());
        }
        fs::remove_dir_all(dir)?;
        Ok(())
    }
}

#[cfg(test)]
mod tap_tests {
    include!("vst/tap_tests.rs");
    pub(super) fn count(f:impl FnOnce())->usize {
        ALLOCS.with(|c| c.set(Some(0)));
        f();
        ALLOCS.with(|c| c.replace(None).unwrap())
    }
}
#[cfg(test)]
pub(crate) fn allocation_count(f:impl FnOnce())->usize { tap_tests::count(f) }

#[test]
fn recycled_state_gate()->Res<()> {
    for name in crate::perf::NAMES[..8].iter().chain(&crate::perf::NAMES[9..]) {
        let s=fixture(name)?;
        let mut h=Host::open(&s,false)?.unwrap();
        let mut fresh=Host::open(&s,false)?.unwrap();
        for i in 0..938 {
            let mut x=std::array::from_fn::<_,512,_>(|j|[((i*512+j) as f32*0.03).sin()*0.9;2]);
            h.run(&mut x,&[]);
        }
        h.stop();
        h.plugin.stop_processing()?;
        h.restart(&s)?;
        let mut diff=0f32;
        for i in 0..100{
            let mut x=std::array::from_fn::<_,512,_>(|j|[((i*512+j) as f32*0.07).sin()*0.25;2]);
            let mut y=x;
            h.run(&mut x,&[]);fresh.run(&mut y,&[]);
            assert!(!h.failed&&!fresh.failed);
            for (x,y) in x.iter().flatten().zip(y.iter().flatten()){diff=diff.max((x-y).abs())}
        }
        println!("reuse {name} diff={diff}");assert_eq!(diff,0.);
    }
    Ok(())
}
#[cfg(test)]
mod magnet_tests;
