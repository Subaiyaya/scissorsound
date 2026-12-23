//! 僅已核准的安裝版 Pitch 使用同一份處理器和原生視窗。其他視窗仍由子程序隔離。
use super::*;
use std::{
    ptr::{null, null_mut},
    sync::Arc,
};
use vst3_host::{ControlLink, PluginWindow};
use windows_sys::Win32::UI::WindowsAndMessaging::*;

#[derive(Clone)]
pub(super) struct Shared {
    pub plugin: Arc<Mutex<Plugin>>,
    pub capture: u32,
}
// 一個主視窗只開一個編輯器。只有建圖與開關視窗會碰登記表。
static OPEN: Mutex<Option<(u64, Shared)>> = Mutex::new(None);
pub(super) fn lookup(id: u64) -> Res<Option<Shared>> {
    let open = OPEN.lock().map_err(|_| "Pitch 視窗登記失敗")?;
    Ok(open
        .as_ref()
        .filter(|(key, _)| *key == id)
        .map(|(_, p)| p.clone()))
}

fn fit_pitch(
    (l, t, r, b): (i32, i32, i32, i32),
    (dw, dh): (i32, i32),
    (x, y, w, h): (i32, i32, i32, i32),
    scale: f32,
) -> (i32, i32, i32, i32) {
    let mw = (1000. * scale).ceil() as i32;
    let mh = (640. * scale).ceil() as i32;
    let w = w.clamp(mw, (r - l - dw).max(mw));
    let h = h.clamp(mh, (b - t - dh).max(mh));
    (
        x.clamp(l, (r - w - dw).max(l)),
        y.clamp(t, (b - h - dh).max(t)),
        w,
        h,
    )
}
pub(super) struct PitchEditor {
    hwnd: usize,
    prefs: PathBuf,
    window: PluginWindow,
    shared: Shared,
    link: ControlLink,
    pub closing: bool,
    previous: Option<pitch_file::PitchFile>,
    saving: Option<std::thread::JoinHandle<Res<State>>>,
}
impl PitchEditor {
    pub fn open(path: &Path, state: &State, owner: usize, id: u64, root: &Path) -> Res<Self> {
        let mut p = restore(path, state)?;
        let capture = p.find_parameter("Capture")?.id;
        p.start_processing()?;
        p.block_transport(stationary())?;
        if p.latency_samples() != 0 {
            return Err("Pitch Rescuer 延遲已改變，請檢查版本".into());
        }
        let link = p.control_link().ok_or("Pitch 無法連結處理器")?;
        let shared = Shared {
            plugin: Arc::new(Mutex::new(p)),
            capture,
        };
        let mut window = PluginWindow::with_link(
            shared.plugin.clone(),
            Some((link.clone(), state.name.clone())),
        );
        window.open()?;
        let prefs = root.join("pitch-window.json");
        let mut hwnd = null_mut();
        unsafe {
            use windows_sys::Win32::Graphics::Gdi::*;
            loop {
                hwnd = FindWindowExW(null_mut(), hwnd, wide("VST3PluginWindow").as_ptr(), null());
                if hwnd.is_null() {
                    return Err("找不到 Pitch 視窗".into());
                }
                let mut pid = 0;
                GetWindowThreadProcessId(hwnd, &mut pid);
                if pid == std::process::id() {
                    break;
                }
            }
            let mut frame = std::mem::zeroed();
            let mut client = std::mem::zeroed();
            GetWindowRect(hwnd, &mut frame);
            GetClientRect(hwnd, &mut client);
            let dw = frame.right - frame.left - client.right;
            let dh = frame.bottom - frame.top - client.bottom;
            let saved = fs::read(&prefs)
                .ok()
                .and_then(|b| serde_json::from_slice::<(i32, i32, i32, i32)>(&b).ok())
                .unwrap_or((frame.left, frame.top, client.right, client.bottom));
            let monitor = MonitorFromPoint(
                windows_sys::Win32::Foundation::POINT {
                    x: saved.0,
                    y: saved.1,
                },
                MONITOR_DEFAULTTONEAREST,
            );
            let mut info: MONITORINFO = std::mem::zeroed();
            info.cbSize = std::mem::size_of::<MONITORINFO>() as u32;
            if GetMonitorInfoW(monitor, &mut info) != 0 {
                let a = info.rcWork;
                let scale = windows_sys::Win32::UI::HiDpi::GetDpiForWindow(hwnd) as f32 / 96.;
                let (x, y, w, h) =
                    fit_pitch((a.left, a.top, a.right, a.bottom), (dw, dh), saved, scale);
                // attach 期間排入的初始請求不能在第一個 timer 覆蓋本機偏好。
                let _=link.take_editor_resize_request();
                let (cw, ch) = shared
                    .plugin
                    .lock()
                    .map_err(|_| "Pitch")?
                    .resize_editor(w, h)
                    .unwrap_or((client.right, client.bottom));
                SetWindowPos(
                    hwnd,
                    null_mut(),
                    x,
                    y,
                    (cw + dw).min(a.right - a.left),
                    (ch + dh).min(a.bottom - a.top),
                    SWP_NOACTIVATE | SWP_NOZORDER,
                );
            }
            SetWindowTextW(hwnd, wide(surface::effect_name(&state.name)).as_ptr());
            if owner != 0 {
                SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, owner as isize);
            }
        }
        *OPEN.lock().map_err(|_| "Pitch 視窗登記失敗")? = Some((id, shared.clone()));
        Ok(Self {
            hwnd: hwnd as usize,
            prefs,
            window,
            shared,
            link,
            closing: false,
            previous: state.pitch_file.clone(),
            saving: None,
        })
    }
    pub fn arm(&mut self) -> Res<()> {
        let mut p = self.shared.plugin.lock().map_err(|_| "Pitch 處理器中斷")?;
        p.set_parameter(self.shared.capture, 1.)?;
        Ok(())
    }
    pub fn poll(&mut self, running: bool, dir: &Path) -> Res<Option<State>> {
        if let Some(job) = &self.saving {
            if !job.is_finished() {
                return Ok(None);
            }
            return self
                .saving
                .take()
                .unwrap()
                .join()
                .map_err(|_| "Pitch 寫入執行緒中斷")?
                .map(Some);
        }
        self.link.service();
        self.window.service_platform_events()?;
        self.closing |= !self.window.is_open();
        if running || !self.closing {
            return Ok(None);
        }
        let mut p = self.shared.plugin.lock().map_err(|_| "Pitch 處理器中斷")?;
        p.set_parameter(self.shared.capture, 0.)?;
        let mut bus = p.create_bus_audio_buffers(1)?;
        p.process_bus_audio(&mut bus)?;
        p.stop_processing()?;
        drop(p);
        unsafe {
            let hwnd = self.hwnd as windows_sys::Win32::Foundation::HWND;
            let mut r = std::mem::zeroed();
            let mut c = std::mem::zeroed();
            if IsIconic(hwnd) == 0
                && GetWindowRect(hwnd, &mut r) != 0
                && GetClientRect(hwnd, &mut c) != 0
            {
                let _ = media::atomic(
                    &self.prefs,
                    &serde_json::to_vec(&(r.left, r.top, c.right, c.bottom))?,
                );
            }
        }
        self.window.close();
        OPEN.lock().map_err(|_| "Pitch 視窗登記失敗")?.take();
        let plugin = self.shared.plugin.clone();
        let dir = dir.to_owned();
        let previous = self.previous.clone();
        self.saving = Some(
            std::thread::Builder::new()
                .name("Pitch 狀態寫入".into())
                .spawn(move || {
                    let mut state = {
                        let p = plugin.lock().map_err(|_| "Pitch 處理器中斷")?;
                        snapshot(&p, true)?
                    };
                    state.externalize(&dir, previous)?;
                    Ok(state)
                })?,
        );
        Ok(None)
    }
}
impl Drop for PitchEditor {
    fn drop(&mut self) {
        self.window.close();
        if let Ok(mut open) = OPEN.lock() {
            open.take();
        }
    }
}
#[test]
fn pitch_work_area() {
    for (w, h) in [(1920, 1040), (1536, 824), (1280, 680)] {
        let (x, y, cw, ch) = fit_pitch((0, 0, w, h), (16, 39), (450, 250, 1280, 800), 1.);
        assert!(
            x >= 0 && y >= 0 && cw >= 1000 && ch >= 640 && x + cw + 16 <= w && y + ch + 39 <= h
        );
    }
}
