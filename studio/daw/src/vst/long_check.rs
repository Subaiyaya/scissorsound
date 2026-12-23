//! 長歌驗收只經 Live 混音到記憶體，狀態取自真實 VST3 的序列化資料。
use super::*;
fn u(b: &[u8], i: usize) -> usize {
    u32::from_le_bytes(b[i..i + 4].try_into().unwrap()) as usize
}
fn state_bytes(s: &State) -> Res<&[u8]> {
    let start = s
        .blob
        .windows(8)
        .position(|b| b == b"1QTP\x03\x00\x00\x00" || b == b"1QTP\x04\x00\x00\x00")
        .ok_or("需使用第三版或第四版 Pitch 狀態")?;
    Ok(&s.blob[start..])
}
fn unpack(s: &State, n: usize) -> Res<(&[u8], Vec<u8>)> {
    let b = state_bytes(s)?;
    let end = 34 + 4 * n;
    if u(b, 30) != n {
        return Err("錄入長度不符".into());
    }
    let mut wet = b[34..end].to_vec();
    let count = u(b, end);
    let notes = &b[end + 4..end + 4 + 48 * count];
    let mut i = end + 4 + notes.len();
    i += 4 + 8 * u(b, i) + 8 * (n * 200 / RATE + 1);
    loop {
        let k = u(b, i);
        i += 4;
        if k == u32::MAX as usize {
            break;
        }
        let len = (n - k).min(2048) * 4;
        wet[4 * k..4 * k + len].copy_from_slice(&b[i..i + len]);
        i += len;
    }
    Ok((notes, wet))
}
fn capture(app: &mut ui::App, at: usize, n: usize, auto: bool, log: &mut fs::File) -> Res<State> {
    let shared = pitch::lookup(app.editor.as_ref().ok_or("外掛未開啟")?.id)?.ok_or("未綁定")?;
    {
        let mut p = shared.plugin.lock().map_err(|_| "Pitch 處理器中斷")?;
        let id = p.find_parameter("Auto")?.id;
        p.set_parameter(id, if auto { 1. } else { 0. })?;
        p.set_parameter(shared.capture, 1.)?;
    }
    let (ctl, mut engine) = transport::Live::new(&app.pr.song, &app.pr.pool, at, false)?;
    let mut changed = app.pr.song.clone();
    changed.tracks[MAIN].fx.push(Insert::on(Effect::Gain(-1.)));
    let pool = app.pr.pool.clone();
    let worker = thread::spawn(move || -> Result<Instant, String> {
        let mut out = [[0.; 2]; BLOCK];
        for i in (0..n).step_by(BLOCK) {
            if i == BLOCK * 10 {
                ctl.update(&changed, &pool);
            }
            engine.process(at + i, &mut out[..BLOCK.min(n - i)], &[]);
        }
        engine.stop()?;
        if !ctl.deferred() {
            return Err("未驗證效果鏈延後".into());
        }
        Ok(Instant::now())
    });
    while !worker.is_finished() {
        pump(app, 16)?
    }
    let start = worker.join().map_err(|_| "播放中斷")??;
    pump(app, 60)?;
    let s = current(app)?;
    writeln!(
        log,
        "capture at={at} n={n} stop_to_snapshot_ms={} state={} deferred=true",
        start.elapsed().as_millis(),
        s.blob.len()
    )?;
    pump(app, 200)?;
    Ok(s)
}
pub(super) fn run(
    mut app: ui::App,
    track: usize,
    mut data: Vec<Frame>,
    root: &Path,
    mut log: fs::File,
) -> Res<()> {
    let n = data.len();
    let first = capture(&mut app, 0, n, true, &mut log)?;
    screen(root, "before")?;
    verify_audio(&first, &data, 0, n, &mut log)?;
    let a = n / 2 - 10 * RATE + 73;
    let b = a + 20 * RATE;
    for frame in &mut data[a..b] {
        for v in frame {
            *v *= 0.45;
        }
    }
    let (file, audio) = codec::store(&app.pr.dir, &data)?;
    app.pr.pool.insert(file.clone(), audio);
    app.pr.song.tracks[track].clips[0].file = file;
    let next = capture(&mut app, a, b - a, false, &mut log)?;
    screen(root, "after")?;
    verify_audio(&next, &data, 0, n, &mut log)?;
    drop(data);
    let (old_notes, wet) = unpack(&first, n)?;
    let (new_notes, new_wet) = unpack(&next, n)?;
    if wet[..a * 4] != new_wet[..a * 4]
        || wet[b * 4..] != new_wet[b * 4..]
        || wet[a * 4..b * 4] == new_wet[a * 4..b * 4]
    {
        return Err("重錄範圍比對失敗".into());
    }
    let keep = |t: &&[u8]| u(t, 12) * RATE / 200 <= a || u(t, 8) * RATE / 200 >= b;
    let edits = old_notes
        .chunks_exact(48)
        .filter(keep)
        .filter(|t| u(t, 36) != 0)
        .count();
    if edits == 0
        || !old_notes
            .chunks_exact(48)
            .filter(keep)
            .all(|t| new_notes.chunks_exact(48).any(|v| t == v))
    {
        return Err("範圍外修音遺失".into());
    }
    let val = |j| f32::from_bits(u(&new_wet, 4 * j) as u32);
    let seam = [(val(a) - val(a - 1)).abs(), (val(b) - val(b - 1)).abs()];
    for k in [a, b - 1] {
        if u(&wet, 4 * k) != u(&new_wet, 4 * k) {
            return Err("接縫端點改變".into());
        }
    }
    writeln!(
        log,
        "outside_wet_exact={} retained_edits={edits} seam_deltas={seam:?}",
        n - (b - a)
    )?;
    drop(first);
    drop(wet);
    drop(new_wet);
    let dir = app.pr.dir.clone();
    let start = Instant::now();
    // 此隔離工程已有固定路徑，經 Ctrl+S 共用動作測試開窗儲存。
    app.pr.unnamed = false;
    app.act(ui::Act::Save(false))?;
    while app.editor.is_some() && start.elapsed() < Duration::from_secs(90) {
        pump(&mut app, 12)?
    }
    if app.editor.is_some() {
        return Err("儲存逾時".into());
    }
    if app.pr.dirty() {
        return Err("開窗儲存未完成".into());
    }
    let elapsed = start.elapsed();
    let save = Instant::now();
    app.pr.save_now()?;
    writeln!(
        log,
        "close_commit_ms={} save_now_ms={} song_bytes={}",
        elapsed.as_millis(),
        save.elapsed().as_millis(),
        dir.join("song.cook").metadata()?.len()
    )?;
    drop(app);
    let start = Instant::now();
    let pr = project::Project::open(dir.clone())?;
    let opened = start.elapsed();
    let mut app = ui::App::new(null_mut(), root.into(), pr);
    app.focus(track);
    app.act(ui::Act::Fx(0))?;
    writeln!(
        log,
        "project_open_ms={} including_plugin_ms={} dir={}",
        opened.as_millis(),
        start.elapsed().as_millis(),
        dir.display()
    )?;
    pump(&mut app, 350)?;
    screen(root, "reopened")?;
    let restored = current(&app)?;
    if restored.blob != next.blob {
        return Err("重開狀態不一致".into());
    }
    drop(restored);
    // 重開後再播，檢查先前修音不會遭空白副本覆寫。
    play(&mut app, a - 2 * RATE, RATE)?;
    if current(&app)?.blob != next.blob {
        return Err("重開播放後狀態改變".into());
    }
    writeln!(log, "PASS exact state bytes={}", next.blob.len())?;
    Ok(())
}

// 專案引擎固定 48 kHz，另用同一宿主的 VST3 匯流排直接驗證 96 kHz 實體模組。
pub(super) fn native96(file: &Path, root: &Path) -> Res<()> {
    let mut log = fs::File::create(root.join("pitch.log"))?;
    let path = suite::path(suite::PITCH);
    let scan = scan(&path, root)?;
    if scan.uid != suite::PITCH_UID {
        return Err("外掛識別碼不符".into());
    }
    const SR: usize = 96000;
    let open = || vst3_host::simple::load_plugin_with_settings(&path, SR as f64, BLOCK);
    let mut p = open()?;
    let capture = p.find_parameter("Capture")?.id;
    let mut buf = p.create_bus_audio_buffers(BLOCK)?;
    p.start_processing()?;
    let n = SR * 600;
    if file.metadata()?.len() != 4 * n as u64 {
        return Err("測試檔需為 96 kHz 十分鐘單聲道 f32".into());
    }
    let mut src = fs::read(file)?;
    let mut last = None;
    for (at, len) in [(0, n), (SR * 290, SR * 20)] {
        let start = Instant::now();
        p.set_parameter(capture, 1.)?;
        for i in (at..at + len).step_by(BLOCK) {
            let count = BLOCK.min(at + len - i);
            buf.block_size = count;
            for bus in buf.inputs.iter_mut().chain(&mut buf.outputs) {
                for ch in &mut bus.channels {
                    ch.resize(count, 0.)
                }
            }
            for k in i..i + count {
                let mut v = f32::from_bits(u(&src, k * 4) as u32);
                if at != 0 {
                    v *= 0.5;
                    src[k * 4..k * 4 + 4].copy_from_slice(&v.to_le_bytes())
                }
                for ch in &mut buf.inputs[0].channels {
                    ch[k - i] = v
                }
            }
            let mut clock = Transport::default().block(i as i64, 137);
            clock.position.quarter_notes = i as f64 * 137. / (60. * SR as f64);
            p.block_transport(clock)?;
            p.process_bus_audio(&mut buf)?;
        }
        p.set_parameter(capture, 0.)?;
        p.block_transport(stationary())?;
        p.process_bus_audio(&mut buf)?;
        let s = snapshot(&p, true)?;
        let raw = state_bytes(&s)?;
        if u(raw, 18) != SR
            || u(raw, 30) != n
            || raw[34..34 + n * 4] != src[..]
            || u(raw, 34 + n * 4) == 0
        {
            return Err("96 kHz 錄入或重錄樣本錯誤".into());
        }
        writeln!(
            log,
            "rate={SR} start={at} recorded={len} exact={n} notes={} state={} ms={}",
            u(raw, 34 + n * 4),
            s.blob.len(),
            start.elapsed().as_millis()
        )?;
        last = Some(s);
    }
    p.stop_processing()?;
    drop(p);
    drop(src);
    let state = last.ok_or("沒有狀態")?;
    let mut p = open()?;
    p.load_state(&state.blob)?;
    if snapshot(&p, true)?.blob != state.blob {
        return Err("96 kHz 工程回讀錯誤".into());
    }
    writeln!(log, "PASS 96 kHz VST3 state exact")?;
    Ok(())
}
