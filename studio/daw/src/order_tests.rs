//! 只用合成檔案、記憶體混音及自家效果，不建立音訊裝置。
use super::*;
use ui::{Act, App, FOOT};

fn drag(app: &mut App, x: i32, y: i32, dx: i32, dy: i32) -> Res<()> {
    app.down(x, y, false)?;
    app.motion(x + dx / 2, y + dy / 2);
    app.motion(x + dx, y + dy);
    app.up(x + dx, y + dy)
}

#[test]
fn tracks_history_and_pages() -> Res<()> {
    let root = Path::new(".local/order/tests").join(media::id());
    let mut pr = project::Project::new(root.clone())?;
    for kind in [Kind::Group, Kind::Bus, Kind::Return] {
        pr.song.tracks.push(Track {
            kind,
            ..Track::new(format!("{kind:?}"))
        });
    }
    for (i, t) in pr.song.tracks.iter_mut().enumerate() {
        if i != 0 {
            t.key = Some(0)
        }
        for k in 1..=7 {
            let mut slot = Insert::on(Effect::Core(0, vec![-(k as f32)]));
            slot.bypass = k == 1;
            slot.automation.insert(0, vec![(0, -1.), (400, k as f32)]);
            t.fx.push(slot);
        }
    }
    let mut app = App::new(std::ptr::null_mut(), root.clone(), pr);
    app.enter_workspace()?;
    let mut canvas = unsafe { surface::Surface::new(1280, 770, 1.)? };
    let y = 770 - FOOT + 22;
    for track in 0..6 {
        app.focus(track);
        app.draw(&mut canvas);
        let before = app.pr.song.clone();
        let mut after = before.clone();
        after.tracks[track].fx[0..3].rotate_left(1);
        // 交替測試第三張卡的最左緣與第三、四張間的空隙。
        drag(&mut app, 475, y, if track % 2 == 0 { 307 } else { 484 }, 0)?;
        assert_eq!(app.pr.song, after);
        app.act(Act::Undo)?;
        assert_eq!(app.pr.song, before);
        app.act(Act::Redo)?;
        assert_eq!(app.pr.song, after);
        app.pr.save_now()?;
        assert_eq!(project::Project::open(root.clone())?.song, after);
        println!(
            "軌 {track} {:?} 旁通 自動化 側鏈 復原 重做 重開一致",
            after.tracks[track].kind
        );
    }
    app.draw(&mut canvas);
    let song = app.pr.song.clone();
    drag(&mut app, 475, y, 40, 0)?;
    drag(&mut app, 475, y, 210, -90)?;
    assert_eq!(app.pr.song, song);
    assert!(app.entered());
    app.down(475, y, false)?;
    app.motion(1240, y);
    app.cancel_edit();
    app.up(1240, y)?;
    assert_eq!(app.pr.song, song);
    app.down(475, y, false)?;
    app.motion(1240, y);
    thread::sleep(Duration::from_millis(510));
    assert!(app.tick()?);
    assert_eq!(app.page, 1);
    app.draw(&mut canvas);
    app.up(910, y)?;
    let mut wanted = song.clone();
    wanted.tracks[5].fx.rotate_left(1);
    assert_eq!(app.pr.song, wanted);
    app.draw(&mut canvas);
    drag(&mut app, 475, y, 0, 0)?;
    assert!(!app.entered());
    app.dismiss();
    app.draw(&mut canvas);
    let disabled = app.pr.song.tracks[5].fx[4].bypass;
    drag(&mut app, 545, y, 0, 0)?;
    assert_ne!(app.pr.song.tracks[5].fx[4].bypass, disabled);
    Ok(())
}

fn render(song: &Song, pool: &Pool, start: usize, frames: usize) -> Res<Vec<Frame>> {
    let mut graph = Graph::new(song, pool)?;
    let mut pos = graph.prime(start);
    let mut out = vec![[0.; 2]; frames];
    for buf in out.chunks_mut(128) {
        graph.render(pos, buf);
        pos += buf.len();
    }
    assert!(!graph.plugin_error);
    Ok(out)
}
#[test]
fn drag_live_order() -> Res<()> {
    let root = Path::new(".local/order/tests").join(media::id());
    let mut pr = project::Project::new(root.clone())?;
    // 片段頭尾各有 96 幀防爆音淡化。前後多供一個區塊，完整四秒測試區間均為正訊號。
    let frames = RATE * 4;
    let data: Vec<_> = (0..frames + 2 * BLOCK)
        .map(|i| [0.47 + 0.04 * (i as f32 * 0.02).sin(); 2])
        .collect();
    let (name, a) = codec::store(&root, &data)?;
    let index = pr.insert(name, a, true, 0)?;
    let mut comp = Insert::on(Effect::Core(3, vec![85., 100., -24., 4., 8., 70., 0.]));
    comp.automation.insert(0, vec![(0, 85.), (RATE, 70.)]);
    pr.song.tracks[index].fx = vec![comp, Insert::on(Effect::Gain(-12.))];
    let theme = surface::Theme::new();
    if suite::installed(&theme.effects[3]) {
        assert_eq!(suite::upgrade(&mut pr.song, None, &root, &theme)?, None);
        assert!(matches!(pr.song.tracks[index].fx[0].effect, Effect::Vst(_)));
    }
    let before = pr.song.clone();
    let mut after = before.clone();
    after.tracks[index].fx.swap(0, 1);
    let original = render(&before, &pr.pool, BLOCK, frames)?;
    let reordered = render(&after, &pr.pool, BLOCK, frames)?;
    let (control, mut engine) = Live::new(&pr.song, &pr.pool, BLOCK, true)?;
    let mut app = App::new(std::ptr::null_mut(), root, pr);
    app.focus(index);
    let mut canvas = unsafe { surface::Surface::new(1280, 770, 1.)? };
    app.draw(&mut canvas);
    let (_tx, done) = mpsc::channel();
    connect(&mut app, control, done);
    let mut out = vec![[0.; 2]; frames];
    let mut switched = None;
    let mut worst = Duration::ZERO;
    for (i, buf) in out.chunks_mut(128).enumerate() {
        if i == 375 {
            drag(&mut app, 475, 770 - FOOT + 22, 252, 2)?;
            assert_eq!(app.pr.song, after);
        }
        let start = Instant::now();
        engine.process(BLOCK + i * 128, buf, &[]);
        worst = worst.max(start.elapsed());
        if engine.revision() != 0 {
            switched.get_or_insert(i * 128);
        } else if i >= 375 {
            thread::sleep(Duration::from_millis(2));
        }
    }
    let change = switched.ok_or("未切換")?;
    assert!(change >= RATE && change < RATE * 2);
    assert_eq!(out[..change], original[..change]);
    let max_diff = |a: &[Frame], b: &[Frame]| {
        a.iter()
            .flatten()
            .zip(b.iter().flatten())
            .map(|(x, y)| (x - y).abs())
            .fold(0f32, f32::max)
    };
    let effect = max_diff(&original, &reordered);
    let error = max_diff(&out[3 * RATE..], &reordered[3 * RATE..]);
    let jump = out
        .windows(2)
        .map(|w| (w[1][0] - w[0][0]).abs())
        .fold(0f32, f32::max);
    let low = out.iter().flatten().copied().fold(f32::INFINITY, f32::min);
    let high = out
        .iter()
        .flatten()
        .copied()
        .fold(f32::NEG_INFINITY, f32::max);
    println!("VST3={} 樣本={} 切換={} 順序峰差={effect:.9} 末秒參考差={error:.9} 相鄰最大差={jump:.9} 最小值={low:.9} 最大值={high:.9} 128幀最慢={worst:?}",matches!(before.tracks[index].fx[0].effect,Effect::Vst(_)),out.len(),change);
    assert!(effect > 0.01 && error < 1e-5 && jump < 0.01);
    assert!(out
        .iter()
        .flatten()
        .all(|v| v.is_finite() && *v > 0. && *v < 1.));
    assert!(!app.active.as_ref().unwrap().live_error.load(Acquire));
    engine.stop()?;
    Ok(())
}

fn connect(app: &mut App, control: Control, done: mpsc::Receiver<Res<Option<Take>>>) {
    app.active = Some(Active {
        live_error: control.error.clone(),
        control,
        stop: Arc::new(false.into()),
        pos: Arc::new(0.into()),
        interrupted: Arc::new(false.into()),
        dropouts: Arc::new(0.into()),
        meters: Arc::new(vec![]),
        main_peaks: Arc::new([0.into(), 0.into()]),
        done,
        recording: false,
        meter: Default::default(),
    });
}
#[test]
#[ignore = "需在隔離桌面提供與安裝版同格式、含已修音結果的 Pitch 測試工程副本"]
fn pitch_reorder() -> Res<()> {
    let dir = PathBuf::from(std::env::var_os("COOK_ORDER_COPY").ok_or("缺少測試工程副本")?);
    let mut pr = project::Project::open(dir.clone())?;
    let pitch = vst::scan(&suite::path(suite::PITCH), &dir)?;
    assert_eq!(pitch.uid, suite::PITCH_UID);
    let t=pr.song.tracks.iter().position(|t|t.fx.len()==1 && matches!(&t.fx[0].effect,Effect::Vst(v) if v.uid==suite::PITCH_UID && v.pitch_file.is_some())).ok_or("未找到測試 Pitch")?;
    pr.song.tracks[t].fx.push(Insert::on(Effect::Gain(-6.)));
    let frames = pr.song.len();
    let reference = render(&pr.song, &pr.pool, 0, frames)?;
    let mut app = App::new(std::ptr::null_mut(), dir.clone(), pr);
    app.focus(t);
    app.act(Act::Fx(0))?;
    let mut screen = unsafe { surface::Surface::new(1280, 770, 1.)? };
    app.draw(&mut screen);
    let before = app.pr.song.tracks[t].fx[0].clone();
    let (ctl, mut engine) = Live::new(&app.pr.song, &app.pr.pool, 0, false)?;
    let (_tx, done) = mpsc::channel();
    connect(&mut app, ctl, done);
    let mut out = vec![[0.; 2]; frames];
    for (i, buf) in out.chunks_mut(128).enumerate() {
        if i == 375 {
            drag(&mut app, 475, 770 - FOOT + 22, 252, 2)?;
            assert_eq!(app.pr.song.tracks[t].fx[1], before);
            assert!(app.status.contains("下次播放"));
            let begin = Instant::now();
            while !app.active.as_ref().unwrap().deferred() {
                assert!(begin.elapsed() < Duration::from_secs(3));
                thread::sleep(Duration::from_millis(1));
            }
            app.tick()?;
            app.draw(&mut screen);
            screen.snapshot(&dir.join("deferred.bmp"))?;
        }
        engine.process(i * 128, buf, &[]);
        assert_eq!(engine.revision(), 0);
    }
    engine.stop()?;
    drop(engine);
    app.active = None;
    let diff = |x: &[Frame], y: &[Frame]| {
        x.iter()
            .flatten()
            .zip(y.iter().flatten())
            .map(|(a, b)| {
                assert!(a.is_finite() && b.is_finite());
                (a - b).abs()
            })
            .fold(0f32, f32::max)
    };
    let peak = diff(&out, &reference);
    println!("Pitch 延後套用 {frames} 幀，與未移動參考峰差 {peak}");
    assert!(peak < 1e-5);
    app.editor.as_mut().unwrap().close()?;
    let begin = Instant::now();
    while app.editor.is_some() {
        app.tick()?;
        assert!(begin.elapsed() < Duration::from_secs(12));
        thread::sleep(Duration::from_millis(10));
    }
    app.pr.save_now()?;
    let next = project::Project::open(dir)?;
    assert_eq!(next.song.tracks[t].fx[1].effect, before.effect);
    let actual = render(&next.song, &next.pool, 0, frames)?;
    let effect = diff(&actual, &reference);
    let (_, mut replay) = Live::new(&next.song, &next.pool, 0, false)?;
    for (i, buf) in out.chunks_mut(128).enumerate() {
        replay.process(i * 128, buf, &[]);
    }
    replay.stop()?;
    let error = diff(&out, &actual);
    println!("重開後 Pitch 狀態一致，換序前後峰差 {effect}，下次播放與新順序參考差 {error}");
    assert!(effect > 0.001 && error < 1e-5);
    Ok(())
}
