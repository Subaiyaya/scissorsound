//! 編輯器獨立於音訊工作執行緒。使用 rust-vst3-host 0.12.0 的 PluginWindow（MIT，見 NOTICE）。
use super::*;
use std::{
    ptr::{null, null_mut},
    sync::Arc,
};
use vst3_host::{PluginWindow, WindowHandle};
use windows_sys::Win32::UI::{HiDpi::*, WindowsAndMessaging::*};

// 父視窗保持可操作。子程序僅載入使用者已核准的檔案。
pub struct Editor {
    pub id: u64,
    remote: Option<Remote>,
    pitch: Option<super::pitch::PitchEditor>,
}
impl Editor {
    pub fn open(state: &State, root: &Path, owner: usize, id: u64) -> Res<Self> {
        let path = approved(state).ok_or("請先重新指定 VST3 檔案")?;
        if state.uid == suite::PITCH_UID && suite::path(suite::PITCH).canonicalize()? == path {
            let pitch = super::pitch::PitchEditor::open(&path, state, owner, id, root)?;
            return Ok(Self {
                id,
                pitch: Some(pitch),
                remote: None,
            });
        }
        Ok(Self {
            id,
            remote: Some(Remote::open(state, root, owner, id)?),
            pitch: None,
        })
    }
    pub fn is_pitch(&self) -> bool {
        self.pitch.is_some()
    }
    pub fn saving_pitch(&self) -> bool {
        self.pitch.as_ref().is_some_and(|p| p.closing)
    }
    pub fn arm_pitch(&mut self) -> Res<()> {
        self.pitch
            .as_mut()
            .ok_or("請從加效果選單載入已安裝的 Pitch Rescuer")?
            .arm()
    }
    pub fn close(&mut self) -> Res<()> {
        if let Some(p) = &mut self.pitch {
            p.closing = true;
            return Ok(());
        }
        self.remote.as_mut().unwrap().close()
    }
    pub fn sync(&mut self, state: &State) -> Res<()> {
        if let Some(r) = &mut self.remote {
            for (id, _, v) in &state.params {
                r._tap.set(*id, *v as f32);
            }
            r.authoritative = true;
            if suite::core_id(&state.uid).is_none() {
                let revision = media::id();
                media::atomic(&r.sync.0, &serde_json::to_vec(&(&revision, state))?)?;
                r.synced = Some((revision, state.clone()));
            }
        }
        Ok(())
    }
    pub fn authoritative(&self) -> bool {
        self.remote.as_ref().is_some_and(|r| r.authoritative)
    }
    pub fn changes(&mut self) -> Option<(bool, Vec<(u32, f64)>)> {
        self.remote.as_mut()?.changes()
    }
    pub fn poll(&mut self, running: bool, dir: &Path) -> Res<Option<State>> {
        if let Some(p) = &mut self.pitch {
            return p.poll(running, dir);
        }
        self.remote.as_mut().unwrap().poll()
    }
}
struct Remote {
    _tap: Arc<tap::Mapping>,
    child: std::process::Child,
    request: Scratch,
    ready: Scratch,
    result: Scratch,
    close: Scratch,
    changes: Scratch,
    sync: Scratch,
    applied: Scratch,
    synced: Option<(String, State)>,
    _publishing: Scratch,
    started: Instant,
    closing: Option<Instant>,
    last: Vec<u8>,
    authoritative: bool,
}
impl Remote {
    pub fn open(state: &State, root: &Path, owner: usize, id: u64) -> Res<Self> {
        let path = approved(state).ok_or("請先重新指定 VST3 檔案")?;
        let request = Scratch::new(root);
        fs::write(&request.0, serde_json::to_vec(state)?)?;
        let tag = format!("Local\\CookTap-{}-{}", std::process::id(), media::id());
        let mapping = Arc::new(tap::Mapping::create(&tag)?);
        tap::register(id, &mapping);
        let exe = std::env::current_exe()?;
        #[cfg(test)]
        let exe = std::env::var_os("WAVE_EDITOR_EXE")
            .map(PathBuf::from)
            .unwrap_or(exe);
        let child = Command::new(exe)
            .arg("--vst-editor")
            .arg(path)
            .arg(&request.0)
            .env("COOK_EDITOR_PARENT", owner.to_string())
            .env("COOK_TAP", tag)
            .creation_flags(0x08000000)
            .spawn()?;
        Ok(Self {
            child,
            _tap: mapping,
            ready: Scratch(request.0.with_extension("ready")),
            result: Scratch(request.0.with_extension("result")),
            close: Scratch(request.0.with_extension("close")),
            changes: Scratch(request.0.with_extension("changes")),
            sync: Scratch(request.0.with_extension("sync")),
            applied: Scratch(request.0.with_extension("applied")),
            synced: None,
            _publishing: Scratch(request.0.with_extension("publishing")),
            request,
            started: Instant::now(),
            closing: None,
            last: vec![],
            authoritative: false,
        })
    }
    pub fn close(&mut self) -> Res<()> {
        if self.closing.is_none() {
            fs::write(&self.close.0, b"close")?;
            self.closing = Some(Instant::now())
        }
        Ok(())
    }
    pub fn changes(&mut self) -> Option<(bool, Vec<(u32, f64)>)> {
        let bytes = fs::read(&self.changes.0).ok()?;
        if bytes == self.last {
            return None;
        }
        let changes = serde_json::from_slice::<(u64, bool, Vec<(u32, f64)>)>(&bytes)
            .map(|(_, preview, values)| (preview, values))
            .or_else(|_| serde_json::from_slice::<Vec<(u32, f64)>>(&bytes).map(|v| (false, v)))
            .ok()?;
        if !changes.0 {
            self.authoritative = false;
        }
        self.last = bytes;
        Some(changes)
    }
    pub fn poll(&mut self) -> Res<Option<State>> {
        if let Some(status) = self.child.try_wait()? {
            if !status.success() {
                return Err("編輯器異常結束，已保留原設定。".into());
            }
            let result: Result<State, String> = serde_json::from_slice(&fs::read(&self.result.0)?)?;
            let state = result?;
            if let Some((rev, original)) = &self.synced {
                if fs::read_to_string(&self.applied.0).ok().as_ref() != Some(rev) {
                    return Ok(Some(original.clone()));
                }
                // 子程序已套用相同版本並比對過同步後的狀態，新的預設可能一併改動參數。
                if state != *original {
                    self.authoritative = false;
                }
            }
            return Ok(Some(state));
        }
        if (!self.ready.0.exists() && self.started.elapsed() > Duration::from_secs(12))
            || self
                .closing
                .is_some_and(|t| t.elapsed() > Duration::from_secs(5))
        {
            return Err("編輯器逾時，已保留原設定。".into());
        }
        Ok(None)
    }
}
impl Drop for Remote {
    fn drop(&mut self) {
        self._tap.disconnect();
        let _ = self.child.kill();
        let _ = self.child.wait();
        let _ = &self.request;
    }
}

pub fn editor_child(path: &Path, request: &Path) -> Res<()> {
    let state: State = serde_json::from_slice(&fs::read(request)?)?;
    let result = show(path, &state, &request.with_extension("ready")).map_err(|e| e.to_string());
    media::atomic(
        &request.with_extension("result"),
        &serde_json::to_vec(&result)?,
    )
}

// 只處理這個子程序自己的 GUI 訊息。限制每輪數量，讓持續重繪的外掛仍能同步參數。
pub(super) fn pump() -> bool {
    unsafe {
        let mut msg = std::mem::zeroed();
        for _ in 0..256 {
            if PeekMessageW(&mut msg, null_mut(), 0, 0, PM_REMOVE) == 0 {
                break;
            }
            if msg.message == WM_QUIT {
                return false;
            }
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
    }
    true
}

fn show(path: &Path, state: &State, ready: &Path) -> Res<State> {
    unsafe {
        SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    }
    let mut plugin = restore(path, state)?;
    let mut ring = std::env::var("COOK_TAP")
        .ok()
        .map(|name| tap::Mapping::open(&name))
        .transpose()?;
    let mut buffers = if ring.is_some() {
        if state.aux
            && plugin
                .audio_bus_layout()?
                .inputs
                .get(1)
                .is_some_and(|b| !b.active)
        {
            plugin.set_bus_active(MediaType::Audio, BusDirection::Input, 1, true)?;
        }
        let buf = plugin.create_bus_audio_buffers(BLOCK)?;
        plugin.start_processing()?;
        Some(buf)
    } else {
        None
    };
    let mut tail = 0usize;
    let mut last_audio = Instant::now();
    let mut clock = Transport::default().block(0, Song::default().bpm);
    if !plugin.has_editor() {
        return Err("外掛沒有原生介面，請使用參數清單".into());
    }
    let shared = Arc::new(Mutex::new(plugin));
    let mut window = PluginWindow::new(shared.clone());
    window.open()?;
    let owner = std::env::var("COOK_EDITOR_PARENT")
        .ok()
        .and_then(|s| s.parse::<usize>().ok())
        .unwrap_or_default() as windows_sys::Win32::Foundation::HWND;
    let mut hwnd = null_mut();
    let position = ready.with_file_name(format!(
        "editor-{}.json",
        state
            .uid
            .bytes()
            .map(|b| format!("{b:02x}"))
            .collect::<String>()
    ));
    unsafe {
        loop {
            hwnd = FindWindowExW(null_mut(), hwnd, wide("VST3PluginWindow").as_ptr(), null());
            if hwnd.is_null() {
                break;
            }
            let mut pid = 0;
            GetWindowThreadProcessId(hwnd, &mut pid);
            if pid == std::process::id() {
                break;
            }
        }
        if !hwnd.is_null() {
            SetWindowTextW(
                hwnd,
                wide(crate::surface::effect_name(&state.name)).as_ptr(),
            );
            if !owner.is_null() && IsWindow(owner) != 0 {
                SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, owner as isize);
            }
            if let Some((x, y)) = fs::read(&position)
                .ok()
                .and_then(|b| serde_json::from_slice::<(i32, i32)>(&b).ok())
            {
                if !windows_sys::Win32::Graphics::Gdi::MonitorFromPoint(
                    windows_sys::Win32::Foundation::POINT { x, y },
                    0,
                )
                .is_null()
                {
                    SetWindowPos(
                        hwnd,
                        null_mut(),
                        x,
                        y,
                        0,
                        0,
                        SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE,
                    );
                }
            }
        }
    }
    let mut pos = None;
    let mut current = BTreeMap::<u32, f64>::new();
    let mut dirty = false;
    let mut gestures = std::collections::BTreeSet::new();
    let mut serial = 0u64;
    let mut preview_at = Instant::now() - Duration::from_millis(40);
    let mut pending_preview = false;
    fs::write(ready, b"open")?;
    let sync = ready.with_extension("sync");
    let incoming = Scratch(ready.with_extension("incoming"));
    let mut synced: Option<(String, State, Vec<u8>)> = None;
    let mut edited = false;
    while window.is_open() {
        if suite::core_id(&state.uid).is_none() && sync.exists() {
            fs::rename(&sync, &incoming.0)?;
            let (rev, next): (String, State) = serde_json::from_slice(&fs::read(&incoming.0)?)?;
            if synced.as_ref().is_none_or(|s| s.0 != rev) {
                let mut p = shared.lock().map_err(|_| "外掛介面中斷")?;
                if buffers.is_some() {
                    p.stop_processing()?;
                }
                if !next.blob.is_empty() {
                    p.load_state(&next.blob)?;
                }
                for (id, _, v) in &next.params {
                    p.set_parameter(*id, *v)?;
                }
                p.service_host_requests()?;
                if buffers.is_some() {
                    p.start_processing()?;
                }
                let baseline = p.save_state()?;
                if let Some(link) = p.control_link() {
                    link.take_dirty();
                }
                synced = Some((rev, next, baseline));
                edited = false;
                current.clear();
                dirty = false;
                pending_preview = false;
                gestures.clear();
            }
        }
        if !pump() {
            break;
        }
        if ready.with_extension("close").exists()
            || (!owner.is_null() && unsafe { IsWindow(owner) } == 0)
        {
            break;
        }
        unsafe {
            let mut r = std::mem::zeroed();
            if !hwnd.is_null() && IsIconic(hwnd) == 0 && GetWindowRect(hwnd, &mut r) != 0 {
                pos = Some((r.left, r.top))
            }
        }
        window.service_platform_events()?;
        {
            let mut plugin = shared.lock().map_err(|_| "外掛介面中斷")?;
            if plugin.service_host_requests()?.reload_component() {
                return Err("外掛要求重新載入，已保留原狀".into());
            }
            if let (Some(tap), Some(buf)) = (&mut ring, &mut buffers) {
                let mut updates = Vec::new();
                tap.changes(|id, v| updates.push((id, v)));
                for (id, v) in updates {
                    plugin.set_parameter(id, v)?;
                }
                let mut render = |audio: &[Frame], key: &[Frame]| -> Res<()> {
                    let n = audio.len();
                    buf.block_size = n;
                    for (i, b) in buf.inputs.iter_mut().enumerate() {
                        let src = match i {
                            0 => audio,
                            1 => key,
                            _ => &[],
                        };
                        let mono = b.channels.len() == 1;
                        for (k, v) in b.channels.iter_mut().enumerate() {
                            v.resize(n, 0.);
                            v.fill(0.);
                            for (dst, x) in v.iter_mut().zip(src) {
                                *dst = if mono {
                                    (x[0] + x[1]) * 0.5
                                } else {
                                    x[k.min(1)]
                                };
                            }
                        }
                    }
                    for b in &mut buf.outputs {
                        for v in &mut b.channels {
                            v.resize(n, 0.);
                            v.fill(0.);
                        }
                    }
                    plugin.block_transport(clock)?;
                    plugin.process_bus_audio(buf)?;
                    clock.position.samples += n as i64;
                    Ok(())
                };
                for _ in 0..32 {
                    let mut result = Ok(());
                    if !tap.pop(|a, k| result = render(a, k)) {
                        break;
                    }
                    result?;
                    last_audio = Instant::now();
                    tail = RATE * 3 / 10;
                }
                if tail > 0 && last_audio.elapsed() >= Duration::from_millis(35) {
                    for _ in 0..2 {
                        let n = tail.min(BLOCK);
                        if n == 0 {
                            break;
                        }
                        render(&[[0.; 2]; BLOCK][..n], &[])?;
                        tail -= n;
                    }
                }
            }
            for e in plugin.take_parameter_edits() {
                match e.kind {
                    vst3_host::ParameterEditKind::BeginGesture => {
                        gestures.insert(e.id);
                    }
                    vst3_host::ParameterEditKind::EndGesture => {
                        gestures.remove(&e.id);
                    }
                    _ => {}
                }
                if let Some(v) = e.value.filter(|v| v.is_finite()) {
                    current.insert(e.id, v.clamp(0., 1.));
                    dirty = true;
                    pending_preview = true;
                    edited = true;
                }
            }
            let preview = !gestures.is_empty();
            if dirty
                && (!preview
                    || (pending_preview && preview_at.elapsed() >= Duration::from_millis(32)))
            {
                serial += 1;
                // 這是可丟棄的 IPC 快照。工程仍使用 media::save 的完整備份及同步寫入。
                let temp = ready.with_extension("publishing");
                fs::write(
                    &temp,
                    serde_json::to_vec(&(serial, preview, current.iter().collect::<Vec<_>>()))?,
                )?;
                fs::rename(&temp, ready.with_extension("changes"))?;
                if !owner.is_null() {
                    unsafe {
                        PostMessageW(owner, 0x8044, 0, hwnd as isize);
                    }
                }
                pending_preview = false;
                preview_at = Instant::now();
                if !preview {
                    current.clear();
                    dirty = false;
                }
            }
        }
        std::thread::sleep(Duration::from_millis(15));
    }
    if let Some(p) = pos {
        let _ = media::atomic(&position, &serde_json::to_vec(&p)?);
    }
    let mut restored = None;
    if let Some((rev, next, baseline)) = synced {
        let p = shared.lock().map_err(|_| "外掛介面中斷")?;
        if !edited
            && !p.control_link().is_some_and(|l| l.take_dirty())
            && p.save_state()? == baseline
        {
            restored = Some(next)
        }
        fs::write(ready.with_extension("applied"), rev)?;
    }
    window.close();
    let mut plugin = shared.lock().map_err(|_| "外掛介面中斷")?;
    if buffers.is_some() {
        plugin.stop_processing()?;
    }
    if let Some(next) = restored {
        return Ok(next);
    }
    finish(&mut plugin, state)
}

fn finish(plugin: &mut Plugin, state: &State) -> Res<State> {
    // 讓獨立 controller 的最後一筆旋鈕變動抵達處理器再存檔，全程不開音訊裝置。
    plugin.service_host_requests()?;
    let mut buf = plugin.create_bus_audio_buffers(BLOCK)?;
    plugin.start_processing()?;
    plugin.block_transport(stationary())?;
    let result = plugin.process_bus_audio(&mut buf);
    plugin.stop_processing()?;
    result?;
    snapshot(plugin, !state.blob.is_empty())
}

// --vst-test 僅使用隱藏父視窗，驗證附掛、卸離、再次附掛與參數存回。
pub(super) fn check(path: &Path, state: &State) -> Res<String> {
    let mut plugin = restore(path, state)?;
    if !plugin.has_editor() {
        return Ok("未提供原生視窗".into());
    }
    let (w, h) = plugin.get_editor_size().unwrap_or((800, 600));
    // 此 HWND 由目前執行緒獨佔，直到已卸離編輯器才銷毀。
    let parent = unsafe {
        CreateWindowExW(
            0,
            wide("STATIC").as_ptr(),
            null(),
            WS_POPUP,
            0,
            0,
            w,
            h,
            null_mut(),
            null_mut(),
            null_mut(),
            null(),
        )
    };
    if parent.is_null() {
        return Err(std::io::Error::last_os_error().into());
    }
    let result = (|| -> Res<()> {
        for _ in 0..2 {
            plugin.open_editor(unsafe { WindowHandle::from_raw(parent) })?;
            let opened = plugin.is_editor_open();
            pump();
            plugin.close_editor()?;
            if !opened || plugin.is_editor_open() {
                return Err("原生視窗未正確卸離".into());
            }
        }
        Ok(())
    })();
    unsafe {
        DestroyWindow(parent);
    }
    result?;
    let mut note = "隱藏開關兩次".to_owned();
    if let Some(p) = plugin
        .get_parameters()?
        .into_iter()
        .find(|p| !p.is_read_only && p.can_automate && p.step_count == 0)
    {
        let target = if p.value < 0.5 { 0.75 } else { 0.25 };
        plugin.set_parameter(p.id, target)?;
        let changed = finish(&mut plugin, state)?;
        let reopened = restore(path, &changed)?;
        let actual = reopened.get_parameter(p.id)?;
        if !actual.is_finite() || (target - actual).abs() > 0.01 {
            return Err("外掛參數變更後未能還原".into());
        }
        note.push_str(&format!(
            "，參數 {} 由 {:.3} 改為 {:.3} 並重載",
            p.id, p.value, actual
        ));
    }
    Ok(note)
}
