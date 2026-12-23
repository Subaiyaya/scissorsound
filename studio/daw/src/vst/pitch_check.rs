//! 靜音整合驗收。從安裝目錄經 App 加入，Live 的輸出只進記憶體，不開裝置。
use super::*;
use std::{io::Write, ptr::null_mut, thread};
use windows_sys::Win32::{Foundation::HWND, Graphics::Gdi::HDC, UI::WindowsAndMessaging::*};

#[link(name = "User32")]
extern "system" {
    fn PrintWindow(hwnd: HWND, dc: HDC, flags: u32) -> i32;
}

#[path = "long_check.rs"]
mod long;
fn pump(app: &mut ui::App, ms: u64) -> Res<()> {
    let begin = Instant::now();
    while begin.elapsed() < Duration::from_millis(ms) {
        if !editor::pump() {
            return Err("視窗提前關閉".into());
        }
        app.tick()?;
        thread::sleep(Duration::from_millis(12));
    }
    Ok(())
}
fn screen(root: &Path, name: &str) -> Res<()> {
    unsafe {
        let mut hwnd = null_mut();
        loop {
            hwnd = FindWindowExW(
                null_mut(),
                hwnd,
                wide("VST3PluginWindow").as_ptr(),
                std::ptr::null(),
            );
            if hwnd.is_null() {
                return Err("找不到測試視窗".into());
            }
            let mut pid = 0;
            GetWindowThreadProcessId(hwnd, &mut pid);
            if pid == std::process::id() {
                break;
            }
        }
        let mut r = std::mem::zeroed();
        if GetWindowRect(hwnd, &mut r) == 0 {
            return Err("視窗範圍錯誤".into());
        }
        let s = surface::Surface::new(r.right - r.left, r.bottom - r.top, 1.)?;
        if PrintWindow(hwnd, s.dc, 2) == 0 {
            return Err("擷取失敗".into());
        }
        s.snapshot(&root.join(format!("{name}.bmp")))
    }
}
fn current(app: &ui::App) -> Res<State> {
    let shared =
        pitch::lookup(app.editor.as_ref().ok_or("沒有開啟編輯器")?.id)?.ok_or("未綁定 Pitch")?;
    let p = shared.plugin.lock().map_err(|_| "Pitch 無回應")?;
    snapshot(&p, true)
}
// PitchTool Plugin.cpp getStateInformation v2。逐樣本核對真實收音及起點。
fn verify_audio(s: &State, source: &[Frame], at: usize, n: usize, log: &mut fs::File) -> Res<()> {
    let offset = s
        .blob
        .windows(8)
        .position(|w| w == b"1QTP\x02\x00\x00\x00" || w == b"1QTP\x03\x00\x00\x00" || w == b"1QTP\x04\x00\x00\x00")
        .ok_or("Pitch 狀態格式不符")?;
    let b = &s.blob[offset..];
    if b.len() < 38 + 4 * n {
        return Err(format!("收音資料不足，狀態僅 {} 位元組", s.blob.len()).into());
    }
    let u = |i| u32::from_le_bytes(b[i..i + 4].try_into().unwrap()) as usize;
    let start = f64::from_le_bytes(b[22..30].try_into().unwrap()) * RATE as f64;
    let notes = u(34 + n * 4);
    writeln!(
        log,
        "rate={} origin={start} frames={} notes={notes} bytes={}",
        u(18),
        u(30),
        s.blob.len()
    )?;
    if u(18) != RATE
        || u(30) != n
        || !start.is_finite()
        || (start - at as f64).abs() > 1e-6
        || !(1..=n * 200 / RATE + 1).contains(&notes)
        || b.len() < 38 + 4 * n + 48 * notes
    {
        return Err("起點、錄入長度或音符錯誤".into());
    }
    let mut peak = 0f32;
    for (i, [l, r]) in source[at..at + n].iter().enumerate() {
        let x = f32::from_bits(u(34 + 4 * i) as u32);
        // 非凍結音軌的兩端有 96 樣本防爆音淡化，兩端均含端點。
        let j = at + i;
        let fade = j.min(source.len() - 1 - j).min(95) as f32 / 95.;
        let expected = (l * fade + r * fade) * 0.5;
        if !x.is_finite() || !expected.is_finite() || (x - expected).abs() > 1e-6 {
            return Err(format!("錄入樣本 {i} 錯位 {x} / {l} / {r}").into());
        }
        peak = peak.max(x.abs())
    }
    if peak < 0.01 {
        return Err("錄入為靜音".into());
    }
    writeln!(log, "peak={peak:.6} validated={n}")?;
    Ok(())
}
fn play(app: &mut ui::App, at: usize, n: usize) -> Res<()> {
    let (_, mut g) = transport::Live::new(&app.pr.song, &app.pr.pool, at, false)?;
    let worker = thread::spawn(move || -> Result<(), String> {
        let mut buf = [[0.; 2]; 337];
        let mut peak = 0f32;
        for i in (0..n).step_by(buf.len()) {
            let count = (n - i).min(buf.len());
            g.process(at + i, &mut buf[..count], &[]);
            if buf[..count].iter().flatten().any(|x| !x.is_finite()) {
                return Err("輸出非有限數".into());
            }
            for x in buf[..count].iter().flatten() {
                peak = peak.max(x.abs());
            }
            if i % 3370 == 0 {
                thread::sleep(Duration::from_millis(4))
            }
        }
        if peak == 0. {
            return Err("重播意外無聲".into());
        }
        g.stop()
    });
    while !worker.is_finished() {
        pump(app, 16)?
    }
    worker.join().map_err(|_| "播放執行緒中斷")??;
    pump(app, 450)?;
    let shared =
        pitch::lookup(app.editor.as_ref().ok_or("視窗已關閉")?.id)?.ok_or("未綁定 Pitch")?;
    let pos = shared
        .plugin
        .lock()
        .map_err(|_| "Pitch 無回應")?
        .transport_position()?;
    let expected = (at + n) as f64 * app.pr.song.bpm as f64 / (60. * RATE as f64);
    if pos.samples != (at + n) as i64
        || !pos.quarter_notes.is_finite()
        || (pos.quarter_notes - expected).abs() > 1e-9
    {
        return Err(format!("停止位置錯誤 {pos:?}").into());
    }
    Ok(())
}
pub fn run(input: &Path, root: &Path) -> Res<()> {
    fs::create_dir_all(root)?;
    if input.extension().is_some_and(|ext| ext == "f32") {
        return long::native96(input, root);
    }
    let mut log = fs::File::create(root.join("pitch.log"))?;
    let dir = root.join(media::id().trim_end_matches(".pcm"));
    let mut pr = project::Project::new(dir.clone())?;
    let data = codec::decode(input)?;
    if data.len() < 10 * RATE {
        return Err("需要至少十秒人聲".into());
    }
    let (file, a) = codec::store(&dir, &data)?;
    let track = pr.insert(file, a, true, 0)?;
    pr.song.bpm = 137;
    let mut app = ui::App::new(null_mut(), root.into(), pr);
    app.enter_workspace()?;
    app.focus(track);
    app.fit();
    app.add_pitch(track)?;
    let begin = Instant::now();
    while app.busy.is_some() && begin.elapsed() < Duration::from_secs(20) {
        pump(&mut app, 30)?
    }
    pump(&mut app, 300)?;
    writeln!(
        log,
        "{} track={track} bpm={} {} {}",
        input.display(),
        app.pr.song.bpm,
        app.status,
        suite::path(suite::PITCH).display()
    )?;
    let state = current(&app)?;
    if state.uid != suite::PITCH_UID {
        return Err("載入外掛錯誤".into());
    }
    let mut canvas = unsafe { surface::Surface::new(1440, 840, 1.)? };
    app.draw(&mut canvas);
    canvas.snapshot(&root.join("track.bmp"))?;
    screen(root, "armed")?;
    if data.len() >= 300 * RATE {
        return long::run(app, track, data, root, log);
    }
    for (step, at, n) in [
        ("capture", 0, 5 * RATE + 123),
        ("seek", 4 * RATE + 159, 4 * RATE + 85),
    ] {
        if at != 0 {
            app.editor.as_mut().ok_or("編輯器已關閉")?.arm_pitch()?
        }
        play(&mut app, at, n)?;
        screen(root, step)?;
        writeln!(log, "{step}")?;
        verify_audio(&current(&app)?, &data, 0, at + n, &mut log)?;
        play(&mut app, at + 12000, 72000)?;
        writeln!(log, "replay")?;
        verify_audio(&current(&app)?, &data, 0, at + n, &mut log)?;
    }
    app.editor.as_mut().ok_or("編輯器已關閉")?.close()?;
    pump(&mut app, 600)?;
    if app.editor.is_some() {
        return Err("未完成儲存".into());
    }
    app.pr.save_now()?;
    drop(app);
    let pr = project::Project::open(dir.clone())?;
    let mut app = ui::App::new(null_mut(), root.into(), pr);
    app.focus(track);
    app.act(ui::Act::Fx(0))?;
    pump(&mut app, 600)?;
    screen(root, "reopened")?;
    writeln!(log, "reopened {}", dir.display())?;
    verify_audio(&current(&app)?, &data, 0, 8 * RATE + 244, &mut log)?;
    // 使用真實錄音工作執行緒的檔案模擬入口，驗證錄音時同樣能收錄軌道播放。
    app.editor.as_mut().ok_or("沒有 Pitch 視窗")?.arm_pitch()?;
    let at = RATE + 321;
    let count = 3 * RATE + 31;
    let rec = transport::Active::start(
        &app.pr,
        at,
        true,
        Default::default(),
        Some(data[..count].to_vec()),
    );
    let take = rec
        .done
        .recv_timeout(Duration::from_secs(15))??
        .ok_or("模擬錄音失敗")?;
    if take.at != at || take.a.samples.len() != count {
        return Err("模擬錄音位置或長度錯誤".into());
    }
    app.pr.take(take)?;
    pump(&mut app, 500)?;
    writeln!(log, "record (simulated file input)")?;
    verify_audio(&current(&app)?, &data, 0, 8 * RATE + 244, &mut log)?;
    screen(root, "record")?;
    writeln!(log, "PASS")?;
    Ok(())
}
