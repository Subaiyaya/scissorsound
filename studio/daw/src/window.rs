use super::*;
use project::Project;
use std::{
    fs,
    mem::zeroed,
    ptr::{null, null_mut},
    sync::atomic::{AtomicBool, Ordering},
    time::Instant,
};
use surface::Surface;
use ui::{Act, App};
use windows_sys::Win32::{
    Foundation::*,
    Graphics::Gdi::*,
    System::{LibraryLoader::GetModuleHandleW, ProcessStatus::*, Threading::*},
    UI::{
        Controls::{WM_MOUSEHOVER, WM_MOUSELEAVE},
        HiDpi::*,
        Input::KeyboardAndMouse::*,
        Shell::*,
        WindowsAndMessaging::*,
    },
};
static REDRAW: AtomicBool = AtomicBool::new(true);
static CLOSE: AtomicBool = AtomicBool::new(false);
unsafe extern "system" fn proc(h: HWND, msg: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    match msg {
        WM_MENUSELECT=>{ui::menu_hover(h,w&0xffff,l as HMENU);0}
        WM_CLOSE => {
            CLOSE.store(true, Ordering::Relaxed);
            0
        }
        WM_ERASEBKGND => 1,
        WM_PAINT => {
            let mut ps = zeroed();
            BeginPaint(h, &mut ps);
            EndPaint(h, &ps);
            REDRAW.store(true, Ordering::Relaxed);
            0
        }
        WM_GETMINMAXINFO => {
            let v = &mut *(l as *mut MINMAXINFO);
            let d = GetDpiForWindow(h) as i32;
            v.ptMinTrackSize = POINT {
                x: 1090 * d / 96,
                y: 625 * d / 96,
            };
            0
        }
        WM_DPICHANGED => {
            let r = &*(l as *const RECT);
            SetWindowPos(
                h,
                null_mut(),
                r.left,
                r.top,
                r.right - r.left,
                r.bottom - r.top,
                SWP_NOACTIVATE | SWP_NOZORDER,
            );
            0
        }
        WM_DESTROY => {
            PostQuitMessage(0);
            0
        }
        _ => DefWindowProcW(h, msg, w, l),
    }
}
fn start(root: &Path, bench: bool) -> Res<(Project, String, bool)> {
    let recent = root.join("last.txt");
    let mut hint = "拖入 WAV、FLAC 或 MP3，或直接錄一段人聲。".to_string();
    if let Some(last) = (!bench)
        .then(|| fs::read_to_string(&recent).ok())
        .flatten()
        .filter(|s| !s.is_empty() && !s.contains('\0'))
    {
        let dir = PathBuf::from(last);
        let recover = dir.join("record.json").exists();
        if dir.join("song.cook").exists() || dir.join("previous.cook.bak").exists() {
            let invalid = fs::read(dir.join("song.cook"))
                .ok()
                .is_none_or(|data| serde_json::from_slice::<Song>(&data).is_err());
            match Project::open(dir) {
                Ok(pr) => {
                    return Ok((
                        pr,
                        if invalid {
                            "主檔損毀，已復原上一份有效的自動存檔。"
                        } else if recover {
                            "已復原上次中斷的錄音。"
                        } else {
                            "已開啟上次專案，所有編輯都會自動儲存。"
                        }
                        .into(),
                        true,
                    ))
                }
                Err(e) => hint = format!("上次專案無法開啟，已保留原檔並另開空白專案。{e}"),
            }
        }
    }
    let pr = Project::new(root.join(format!("翻唱-{}", media::id().trim_end_matches(".pcm"))))?;
    Ok((pr, hint, false))
}
unsafe fn pressed(v: u16) -> bool {
    GetKeyState(v as i32) < 0
}
// 單擊數字仍開啟數值輸入，系統雙擊時間內第二下則只做一次歸零。
#[derive(Default)]
struct ValueClick {
    pending: Option<(Act, i32, i32, u32)>,
}
impl ValueClick {
    fn press(&mut self, action: Act, x: i32, y: i32, time: u32, timeout: u32) -> bool {
        if let Some((last, l, t, when)) = self.pending.take() {
            if action == last
                && x.abs_diff(l) <= 5
                && y.abs_diff(t) <= 5
                && time.wrapping_sub(when) <= timeout
            {
                return true;
            }
        }
        self.pending = Some((action, x, y, time));
        false
    }
}
unsafe fn event(a: &mut App, m: &MSG, click: &mut ValueClick) -> Res<bool> {
    let x = (m.lParam as i16) as i32 * 96 / GetDpiForWindow(a.hwnd) as i32;
    let y = ((m.lParam >> 16) as i16) as i32 * 96 / GetDpiForWindow(a.hwnd) as i32;
    if matches!(
        m.message,
        WM_DROPFILES | WM_RBUTTONUP | WM_MOUSEWHEEL | WM_KEYDOWN | WM_KILLFOCUS | WM_SIZE
    ) {
        click.pending = None;
        a.clear_hint();
    }
    match m.message {
        0x8044 if GetWindow(m.lParam as HWND,GW_OWNER)==a.hwnd => return a.flush_editor(),
        0x8043 => {
            let source=m.lParam as HWND;
            if source.is_null() || GetWindow(source,GW_OWNER)!=a.hwnd {return Ok(false)}
            let Some(editor)=a.editor.as_ref() else{return Ok(false)};
            let action=match m.wParam {
                1=>Act::Play,2=>Act::Home,3=>Act::Loop,
                4 if !editor.is_pitch()=>Act::Undo,
                5 if !editor.is_pitch()=>Act::Redo,
                6=>Act::Save(false),_=>return Ok(false),
            };
            a.act(action)?;
        }
        WM_MOUSEHOVER => return Ok(a.show_hint(x, y)),
        WM_MOUSELEAVE => return Ok(a.clear_hint()),
        WM_TIMER => {
            if let Some((action, x, y, when)) = click.pending {
                if m.time.wrapping_sub(when) > GetDoubleClickTime() && !pressed(VK_LBUTTON) {
                    click.pending = None;
                    if !matches!(action, Act::Name(_))
                        && a.hit(x, y) == Some(action)
                        && a.busy.is_none()
                        && a.drag.is_none()
                    {
                        if !matches!(action, Act::Fader(_)) {
                            a.act(action)?
                        }
                        return Ok(true);
                    }
                }
            }
            return a.tick();
        }
        WM_DROPFILES => {
            let d = m.wParam as HDROP;
            let mut buf = [0u16; 32768];
            let count=DragQueryFileW(d,u32::MAX,null_mut(),0);
            let mut paths=Vec::new();
            for i in 0..count{
                let n=DragQueryFileW(d,i,buf.as_mut_ptr(),32768);
                if n>0{paths.push(PathBuf::from(String::from_utf16_lossy(&buf[..n as usize])))}
            }
            let mut point=POINT{x:0,y:0};
            DragQueryPoint(d,&mut point);
            DragFinish(d);
            let dpi=GetDpiForWindow(a.hwnd) as i32;
            if !paths.is_empty(){a.drop_files(paths,point.x*96/dpi,point.y*96/dpi)?}
        }
        WM_MBUTTONDOWN if a.drag.is_none() && a.entered()=>{
            a.middle=Some((x,a.left));a.follow=false;SetCapture(a.hwnd);
        }
        WM_MBUTTONUP=>{a.middle=None;ReleaseCapture();}
        WM_LBUTTONDOWN => {
            a.clear_hint();
            if let Some(action @ Act::Name(i)) = a.hit(x, y) {
                if i != MAIN && click.press(action, x, y, m.time, GetDoubleClickTime()) {
                    a.focus(i);
                    a.act(Act::RenameTrack)?;
                    return Ok(true);
                }
            }
            if a.clear_peak(x,y){return Ok(true)}
            if let Some(action @ (Act::Pan(_) | Act::Vol(_) | Act::Fader(_))) = a.hit(x, y) {
                if click.press(action, x, y, m.time, GetDoubleClickTime()) {
                    a.reset_mix_value(action)?;
                } else {
                    a.down(x,y,pressed(VK_SHIFT))?;
                    SetCapture(a.hwnd);
                }
                return Ok(true);
            }
            if !matches!(a.hit(x, y), Some(Act::Name(_))) {
                click.pending = None;
            }
            a.down_mod(
                x,
                y,
                pressed(VK_SHIFT),
                pressed(VK_CONTROL),
                pressed(VK_MENU),
            )?;
            if a.drag.is_some() {
                SetCapture(a.hwnd);
            }
        }
        WM_MOUSEMOVE => {
            if let Some((ox,left))=a.middle{
                a.left=(left as f64+(ox-x) as f64*a.spp).clamp(0.,(RATE*86399) as f64) as usize;
                return Ok(true)
            }
            if matches!(a.drag,Some(ui::Drag::Fader(_))) && (a.mouse.0.abs_diff(x)>=3 || a.mouse.1.abs_diff(y)>=3){click.pending=None;}
            a.fine=pressed(VK_SHIFT);
            if a.drag.is_none() {
                return Ok(a.hover(x, y));
            }
            if matches!(a.drag, Some(ui::Drag::Header(_)))
                && (x.abs_diff(a.mouse.0) > 4 || y.abs_diff(a.mouse.1) > 4)
            {
                click.pending = None;
            }
            a.hold_alt(pressed(VK_MENU));
            a.motion(x, y)
        }
        WM_LBUTTONUP => {
            ReleaseCapture();
            a.up(x, y)?
        }
        WM_RBUTTONUP => {
            if let Some(Act::Fx(i) | Act::Bypass(i) | Act::FxMenu(i)) = a.hit(x,y) {
                a.slot_menu(i)?;
            } else if y >= ui::TOP && y < a.height - ui::FOOT && a.entered() {
                if let Some(i) = a.track_at(y) {
                    a.act(Act::TrackMenu(i))?
                } else if a.hit(x, y) == Some(Act::Add) {
                    a.act(Act::Add)?
                } else {
                    a.act(Act::NewVoice)?
                }
            }
        }
        WM_MOUSEWHEEL => {
            if !a.entered() {
                return Ok(false);
            }
            let dir=a.wheel_steps((m.wParam>>16) as i16 as i32);
            if dir==0{return Ok(false)}
            let mut p = POINT {
                x: m.lParam as i16 as i32,
                y: (m.lParam >> 16) as i16 as i32,
            };
            ScreenToClient(a.hwnd, &mut p);
            let dpi=GetDpiForWindow(a.hwnd) as i32;
            let (px,py)=(p.x*96/dpi,p.y*96/dpi);
            if pressed(VK_CONTROL){a.zoom_at(px,dir)}
            else if let Some(act @ (Act::Fader(_)|Act::Vol(_)|Act::Pan(_)))=a.hit(px,py){
                a.mix_wheel(act,dir,pressed(VK_SHIFT))?;
            }else if py>=a.height-ui::FOOT&&py<a.height-ui::FOOT+48&&px>=426{
                a.page_chain(dir)
            }else if px<ui::LEFT {
                a.first = (a.first as i32 - dir).clamp(
                    0,
                    (a.pr.song.track_rows().len() + 1).saturating_sub(a.rows()) as i32,
                ) as usize
            } else if pressed(VK_SHIFT) {
                a.follow=false;
                a.left = (a.left as f64 - dir as f64 * a.spp * 140.)
                    .clamp(0., (RATE * 86399) as f64) as usize
            } else {
                a.zoom_at(p.x * 96 / GetDpiForWindow(a.hwnd) as i32, dir)
            }
        }
        WM_KEYDOWN => {
            let ctrl = pressed(VK_CONTROL);
            let key = m.wParam as u16;
            let cmd = match (ctrl, key) {
                (true, 83) => Act::Save(pressed(VK_SHIFT)),
                (true, 90) if pressed(VK_SHIFT) => Act::Redo,
                (true, 90) => Act::Undo,
                (true, 84) => Act::NewVoice,
                (true, 67) => Act::CopyClips,
                (true, 88) => Act::CutClips,
                (true, 86) => Act::PasteClips,
                (true, 68) => Act::Duplicate,
                (false, 66) => Act::Blade,
                (true, 89) => Act::Redo,
                (true, 79) => Act::Open,
                (true, 69) => Act::Export,
                (true, 73) => Act::Import,
                (false,VK_SPACE) if pressed(VK_SHIFT)=>{
                    if m.lParam & (1<<30)==0 {a.stop_at_start()?;}
                    return Ok(true)
                }
                (false, VK_SPACE) => Act::Play,
                (false, 82) => Act::Record,
                (false, VK_DELETE) => Act::Remove,
                (false, 83) => Act::Split,
                (false, 67) => Act::Comp,
                (false, 76) => Act::Loop,
                (false, 77) => Act::Marker,
                (false, VK_HOME) => Act::Home,
                (false, VK_OEM_PLUS) => Act::Zoom(1),
                (false, VK_OEM_MINUS) => Act::Zoom(-1),
                (_, VK_ESCAPE) => {
                    if a.dismiss() {
                        return Ok(true);
                    }
                    a.cancel_edit();
                    ReleaseCapture();
                    return Ok(true);
                }
                _ => return Ok(false),
            };
            if m.lParam & (1 << 30) == 0 {
                a.act(cmd)?
            }
        }
        _ => return Ok(false),
    }
    Ok(true)
}
unsafe fn memory() -> (usize, usize) {
    let mut mem: PROCESS_MEMORY_COUNTERS_EX = zeroed();
    let len = std::mem::size_of_val(&mem) as u32;
    GetProcessMemoryInfo(
        GetCurrentProcess(),
        (&mut mem as *mut PROCESS_MEMORY_COUNTERS_EX).cast(),
        len,
    );
    (mem.WorkingSetSize, mem.PrivateUsage)
}
unsafe fn benchmark(app: &mut App, begin: Instant) -> Res<()> {
    let dst = app.root.clone();
    let mut screen = Surface::new(1280, 770, 1.)?;
    app.draw(&mut screen);
    GdiFlush();
    let elapsed = begin.elapsed().as_secs_f64() * 1000.;
    let mut creation: FILETIME = zeroed();
    let mut exit = zeroed();
    let mut kernel = zeroed();
    let mut user = zeroed();
    let ok = GetProcessTimes(
        GetCurrentProcess(),
        &mut creation,
        &mut exit,
        &mut kernel,
        &mut user,
    );
    let born = (creation.dwHighDateTime as u64) << 32 | creation.dwLowDateTime as u64;
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)?
        .as_nanos()
        / 100
        + 116444736000000000;
    let total = if ok != 0 {
        now.saturating_sub(born as u128) as f64 / 10000.
    } else {
        elapsed
    };
    let empty = memory();
    screen.snapshot(&dst.join("first.bmp"))?;
    app.act(Act::Settings)?;
    app.draw(&mut screen);
    screen.snapshot(&dst.join("devices.bmp"))?;
    app.dismiss();
    let mut song = app.pr.song.clone();
    let data = (0..RATE * 40)
        .map(|i| {
            let t = i as f32 / RATE as f32;
            let env = 0.30
                + 0.27 * (t * 3.71).sin().abs()
                + 0.24 * (t * 27.9).sin()
                + 0.12 * (t * 65.).sin();
            let y = env * ((t * 1263.).sin() + 0.25 * (t * 3791.).sin());
            [y, y]
        })
        .collect::<Vec<_>>();
    let (key, a) = codec::store(&app.pr.dir, &data)?;
    app.pr.pool.insert(key.clone(), a);
    for i in 0..8 {
        song.add(key.clone(), data.len(), i > 0, 0);
    }
    // 隱藏測試用的編曲保留多軌負載，以不同片段位置檢查裁切、字距及游標。
    song.tracks[0].db = -5.;
    song.tracks[3].name = "主唱".into();
    song.tracks[4].name = "疊唱".into();
    song.tracks[4].db = -8.;
    for (i, spans) in [
        (3, vec![(2, 12), (15, 10), (28, 8)]),
        (4, vec![(14, 9), (27, 10)]),
    ] {
        let source = song.tracks[i].clips[0].clone();
        song.tracks[i].clips = spans
            .into_iter()
            .map(|(at, len)| Clip {
                at: at * RATE,
                src: at * RATE,
                len: len * RATE,
                ..source.clone()
            })
            .collect();
    }
    app.pr.commit(song)?;
    app.fit();
    app.focus(3);
    app.clip = Some(0);
    app.at = RATE * 12;
    app.status = "已放入伴奏與人聲。Shift 拖選一句，再按「挑這句」。".into();
    app.draw(&mut screen);
    screen.snapshot(&dst.join("session.bmp"))?;
    if std::env::var_os("COOK_SCREENSHOTS").is_some(){
        app.act(Act::Chain)?;
        app.act(Act::Cook(1))?;
        for (i,code) in i18n::CODES.iter().enumerate(){
            i18n::set(i);
            for (name,action) in [("session",None),("settings",Some(Act::Settings)),("export",Some(Act::Export))] {
                if let Some(a)=action{app.act(a)?}
                app.draw(&mut screen);
                screen.snapshot(&dst.join(format!("{name}-{code}.bmp")))?;
                app.dismiss();
            }
        }
        return Ok(())
    }
    app.act(Act::Chain)?;
    app.draw(&mut screen);
    screen.snapshot(&dst.join("effects.bmp"))?;
    app.act(Act::Cook(1))?;
    app.draw(&mut screen);
    screen.snapshot(&dst.join("cooked.bmp"))?;
    app.act(Act::Route)?;
    app.draw(&mut screen);
    screen.snapshot(&dst.join("routing.bmp"))?;
    app.dismiss();
    app.act(Act::Export)?;
    app.draw(&mut screen);
    screen.snapshot(&dst.join("export.bmp"))?;
    app.dismiss();
    let mut times = vec![];
    for i in 0..150 {
        app.at = RATE * i / 10;
        app.status = "已放入伴奏與人聲。Shift 拖選一句，再按「挑這句」。".into();
        app.spp = if i % 2 == 0 { 1600. } else { 900. };
        let t = Instant::now();
        app.draw(&mut screen);
        GdiFlush();
        times.push(t.elapsed().as_secs_f64() * 1000.);
    }
    times.sort_by(f64::total_cmp);
    let load = memory();
    let mut hidpi = Surface::new(1920, 1155, 1.5)?;
    app.draw(&mut hidpi);
    hidpi.snapshot(&dst.join("dpi.bmp"))?;
    let stats = serde_json::json!({"process_to_first_ms":total,"first_ms":elapsed,"idle_working":empty.0,"idle_private":empty.1,"project_working":load.0,"project_private":load.1,"draw_p50_ms":times[75],"draw_p95_ms":times[142],"draw_max_ms":times[149]});
    fs::write(dst.join("bench.json"), serde_json::to_vec_pretty(&stats)?)?;
    // 完成標準效能量測後才擷取這台電腦實際啟動時的可用尺寸。
    let mut rect = zeroed();
    GetClientRect(app.hwnd, &mut rect);
    let mut actual = Surface::new(
        rect.right,
        rect.bottom,
        GetDpiForWindow(app.hwnd) as f32 / 96.,
    )?;
    let mut first = App::new(app.hwnd, dst.clone(), Project::new(dst.join(media::id()))?);
    first.draw(&mut actual);
    actual.snapshot(&dst.join("actual-home.bmp"))?;
    first.act(Act::Enter)?;
    first.draw(&mut actual);
    actual.snapshot(&dst.join("actual-blank.bmp"))?;
    app.draw(&mut actual);
    app.fit();
    app.focus(3);
    app.act(Act::Arm(3))?;
    app.act(Act::Mute(0))?;
    app.act(Act::Solo(3))?;
    app.act(Act::FlipTrack(3))?;
    app.draw(&mut actual);
    actual.snapshot(&dst.join("actual-session.bmp"))?;
    app.active = Some(transport::Active::start(
        &app.pr,
        0,
        true,
        Default::default(),
        Some(vec![[0.1; 2]; RATE]),
    ));
    app.draw(&mut actual);
    actual.snapshot(&dst.join("actual-recording.bmp"))?;
    offline::finish(app)?;
    app.act(Act::Name(3))?;
    app.act(Act::Remove)?;
    app.draw(&mut actual);
    actual.snapshot(&dst.join("actual-deleted.bmp"))?;
    app.act(Act::Undo)?;
    Ok(())
}
pub unsafe fn run(bench: bool) -> Res<()> {
    let begin = Instant::now();
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    let instance = GetModuleHandleW(null());
    let class = wide("ct_daw_native");
    let mut wc: WNDCLASSW = zeroed();
    wc.hInstance = instance;
    wc.lpfnWndProc = Some(proc);
    wc.lpszClassName = class.as_ptr();
    wc.hCursor = LoadCursorW(null_mut(), IDC_ARROW);
    if RegisterClassW(&wc) == 0 {
        return Err("無法建立視窗類別".into());
    }
    let d = GetDpiForSystem() as i32;
    let w = CreateWindowExW(
        WS_EX_ACCEPTFILES,
        class.as_ptr(),
        wide(&surface::Theme::new().name).as_ptr(),
        WS_OVERLAPPEDWINDOW,
        CW_USEDEFAULT,
        CW_USEDEFAULT,
        (1280 * d / 96).min(GetSystemMetrics(SM_CXSCREEN)),
        (810 * d / 96).min(GetSystemMetrics(SM_CYSCREEN) - 40),
        null_mut(),
        null_mut(),
        instance,
        null(),
    );
    if w.is_null() {
        return Err("無法開啟視窗".into());
    }
    let root = if bench {
        PathBuf::from(".local/bench")
    } else {
        std::env::current_exe()?.parent().unwrap().join("Projects")
    };
    fs::create_dir_all(&root)?;
    if !bench {i18n::load(&root)}
    let (pr, status, reopened) = start(&root, bench)?;
    let mut a = App::new(w, root, pr);
    if a.status.starts_with('⚠'){a.status=format!("{} / {status}",a.status)}else{a.status=status}
    if bench {
        let r = benchmark(&mut a, begin);
        DestroyWindow(w);
        return r;
    }
    a.opts = transport::Options::load(&a.root);
    a.hardware = true;
    if reopened {
        a.enter_workspace()?
    }
    if a.pr.song.len() > 0 {
        a.fit()
    }
    ShowWindow(w, SW_SHOW);
    SetTimer(w, 1, 32, None);
    let mut surface: Option<Surface> = None;
    let mut size = (0, 0, 0);
    let mut msg = zeroed();
    let mut click = ValueClick::default();
    while GetMessageW(&mut msg, null_mut(), 0, 0) > 0 {
        // 同程序的 Pitch 原生視窗與 JUCE 計時器自行處理鍵盤、滑鼠及重繪。
        if msg.hwnd != w {
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
            continue;
        }
        let redraw = match event(&mut a, &msg, &mut click) {
            Ok(v) => v,
            Err(e) => {
                a.status = format!("⚠ {e}");
                true
            }
        };
        if !matches!(
            msg.message,
            WM_DROPFILES
                | WM_LBUTTONDOWN
                | WM_LBUTTONUP
                | WM_MOUSEMOVE
                | WM_RBUTTONUP
                | WM_MOUSEWHEEL
                | WM_KEYDOWN
        ) {
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
        if CLOSE.load(Ordering::Relaxed) {
            if let Some(r) = &a.active {
                r.stop.store(true, Ordering::Release)
            } else if let Some(e) = &mut a.editor {
                let _ = e.close();
            } else if a.busy.is_none() {
                CLOSE.store(false, Ordering::Relaxed);
                match a.confirm_save(){Ok(true)=>break,Ok(false)=>(),Err(e)=>a.status=format!("⚠ {e}")}
                REDRAW.store(true,Ordering::Relaxed);
            }
        }
        if (redraw || REDRAW.swap(false, Ordering::Relaxed)) && IsIconic(w) == 0 {
            let mut rect = zeroed();
            GetClientRect(w, &mut rect);
            let new = (rect.right, rect.bottom, GetDpiForWindow(w));
            if new.0 < 1 || new.1 < 1 {
                continue;
            }
            if size != new {
                surface = Some(Surface::new(new.0, new.1, new.2 as f32 / 96.)?);
                size = new
            }
            let canvas = surface.as_mut().unwrap();
            let name=a.pr.dir.file_name().unwrap_or_default().to_string_lossy();
            let mark=if a.pr.dirty() {" *"}else{""};
            SetWindowTextW(w,wide(&format!("{name}{mark}  —  Cover Cooker")).as_ptr());
            a.draw(canvas);
            let dc = GetDC(w);
            canvas.blit(dc);
            ReleaseDC(w, dc);
        }
    }
    KillTimer(w, 1);
    DestroyWindow(w);
    Ok(())
}

#[cfg(test)]
#[test]
fn double_click_requires_same_value() {
    let mut click = ValueClick::default();
    assert!(!click.press(Act::Pan(1), 10, 10, 1, 500));
    assert!(!click.press(Act::Vol(1), 10, 10, 240, 500));
    assert!(click.press(Act::Vol(1), 11, 10, 470, 500));
    assert!(!click.press(Act::Fader(3), 10, 10, 800, 500));
    assert!(!click.press(Act::Fader(3), 10, 10, 1400, 500));
    assert!(click.press(Act::Fader(3), 10, 10, 1450, 500));
}
