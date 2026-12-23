use super::*;
use ui::{Act, App, LEFT};
fn connect(app: &mut App, control: Control, recording: bool) -> mpsc::Sender<Res<Option<Take>>> {
    let (tx, done) = mpsc::channel();
    app.active = Some(Active {
        live_error: control.error.clone(),
        control,
        stop: Default::default(),
        pos: Default::default(),
        interrupted: Default::default(),
        dropouts: Default::default(),
        meters: Default::default(),
        main_peaks: Default::default(),
        done,
        recording,
        meter: Default::default(),
    });
    tx
}
#[test]
fn recording_pages_then_restores() -> Res<()> {
    let root = Path::new(".local/review").join(media::id());
    let mut app = App::new(
        std::ptr::null_mut(),
        root.clone(),
        project::Project::new(root.clone())?,
    );
    app.width = 1206;
    app.left = 2000;
    app.spp = 48.;
    app.at = 3000;
    let tx = connect(&mut app, Control::new(), true);
    for i in 0..=400 {
        let at = 3000 + i * 480;
        app.active.as_ref().unwrap().pos.store(at, Release);
        app.tick()?;
        assert!(
            (LEFT..app.width).contains(&app.x(at)),
            "at={at} left={}",
            app.left
        );
        if i == 150 {
            app.spp = 40.;
        }
    }
    let mut w = Writer::start(&root, 3000, None)?;
    w.push(&vec![[0.2; 2]; 4 * RATE])?;
    tx.send(Ok(Some(w.close()?))).unwrap();
    app.tick()?;
    assert_eq!((app.at, app.left, app.spp), (3000, 2000, 48.));
    Ok(())
}
#[test]
fn live_drag_chain() -> Res<()> {
    // 只有隔離桌面腳本會提供這兩個變數。
    let Some(dir) = std::env::var_os("WAVE_CHAIN") else {
        return Ok(());
    };
    let dir = PathBuf::from(dir);
    let path = PathBuf::from(std::env::var_os("WAVE_MODULE").unwrap());
    let mut pr = project::Project::new(dir.join("song"))?;
    let data: Vec<_> = (0..RATE * 20)
        .map(|i| [0.9 * (std::f32::consts::TAU * (i % 48) as f32 / 48.).sin(); 2])
        .collect();
    let (f, a) = codec::store(&pr.dir, &data)?;
    pr.insert(f, a, false, 0)?;
    let mut state = vst::scan(&path, &dir)?;
    println!("module {} {:?}", path.display(), state.params);
    state.params[0].2 = 0.90;
    state.params[1].2 = 1.;
    pr.song.tracks[0].fx.push(Insert::on(Effect::Vst(state)));
    let mut app = App::new(std::ptr::null_mut(), dir.clone(), pr);
    app.enter_workspace()?;
    app.focus(0);
    app.act(Act::Fx(0))?;
    let before = app.pr.song.clone();
    let rev = app.pr.revision();
    let (ctl, mut engine) = Live::new(&before, &app.pr.pool, 0, false)?;
    let tx = connect(&mut app, ctl, false);
    let start = Instant::now();
    while !dir.join("go").exists() {
        assert!(start.elapsed() < Duration::from_secs(15));
        app.tick()?;
        thread::sleep(Duration::from_millis(5))
    }
    let mut buf = [[0.; 2]; 480];
    let mut reference = 0.;
    let mut changed = false;
    let begin = Instant::now();
    for i in 0..1100 {
        app.tick()?;
        engine.process(i * 480, &mut buf, &[]);
        assert!(!engine.failed());
        let peak = buf.iter().map(|x| x[0].abs()).fold(0., f32::max);
        if i == 99 {
            reference = peak;
            std::fs::write(dir.join("playing"), [])?;
        }
        if i > 100 && !dir.join("release").exists() {
            assert_eq!(app.pr.song, before);
            assert_eq!(app.pr.revision(), rev);
            if (peak - reference).abs() > 0.01 && !changed {
                println!(
                    "held output {reference} -> {peak} revision {}",
                    engine.revision()
                );
                changed = true;
                std::fs::write(dir.join("previewed"), [])?;
            }
        }
        if app.pr.revision() > rev {
            std::fs::write(dir.join("committed"), [])?;
            break;
        }
        thread::sleep(Duration::from_millis((i + 1) as u64 * 10).saturating_sub(begin.elapsed()));
    }
    assert!(changed, "no audible preview while held");
    assert_eq!(app.pr.revision(), rev + 1);
    assert_ne!(app.pr.song, before);
    assert_eq!(
        project::Project::open(app.pr.dir.clone())?.song.tracks[0].fx[0].effect,
        app.pr.song.tracks[0].fx[0].effect
    );
    app.pr.unnamed = false;
    app.act(Act::Save(false))?;
    let saved: Song = serde_json::from_slice(&std::fs::read(app.pr.dir.join("saved.cook"))?)?;
    assert_eq!(
        saved.tracks[0].fx[0].effect,
        app.pr.song.tracks[0].fx[0].effect
    );
    app.act(Act::Undo)?;
    assert_eq!(app.pr.song, before);
    app.act(Act::Redo)?;
    assert_eq!(
        saved.tracks[0].fx[0].effect,
        app.pr.song.tracks[0].fx[0].effect
    );
    app.act(Act::Undo)?;
    assert_eq!(app.pr.song, before);
    engine.stop()?;
    tx.send(Ok(None)).unwrap();
    app.tick()?;
    app.editor.as_mut().unwrap().close()?;
    let now = Instant::now();
    while app.editor.is_some() {
        app.tick()?;
        assert!(now.elapsed() < Duration::from_secs(7));
        thread::sleep(Duration::from_millis(10))
    }
    assert_eq!(app.pr.song, before);
    println!("save/undo/redo/undo/close verified");
    let other = path.with_file_name("Snake Silencer.vst3");
    let second = vst::scan(&other, &dir)?;
    app.pr.song.tracks[0]
        .fx
        .push(Insert::on(Effect::Vst(second)));
    let wait = |app: &mut App, old: u64| -> Res<()> {
        let started = Instant::now();
        loop {
            app.tick()?;
            if app.editor.as_ref().is_some_and(|e| e.id != old)
                && std::fs::read_dir(&dir)?
                    .flatten()
                    .any(|e| e.path().extension().is_some_and(|x| x == "ready"))
            {
                break;
            }
            assert!(started.elapsed() < Duration::from_secs(8));
            thread::sleep(Duration::from_millis(15))
        }
        Ok(())
    };
    app.act(Act::Fx(0))?;
    wait(&mut app, 0)?;
    let first = app.editor.as_ref().unwrap().id;
    app.act(Act::Fx(1))?;
    wait(&mut app, first)?;
    let next = app.editor.as_ref().unwrap().id;
    assert_eq!(app.pr.song.tracks[0].fx[1].editor_id, next);
    app.test_remove_slot(0, 0)?;
    assert_eq!(app.pr.song.tracks[0].fx[0].editor_id, next);
    assert_eq!(app.editor.as_ref().unwrap().id, next);
    app.editor.as_mut().unwrap().close()?;
    let now = Instant::now();
    while app.editor.is_some() {
        app.tick()?;
        assert!(now.elapsed() < Duration::from_secs(7));
        thread::sleep(Duration::from_millis(10))
    }
    println!("switch_editor_one_click/remove_while_other_editor_open verified");
    Ok(())
}
#[test]
fn loop_during_simulated_playback() -> Res<()> {
    let root = Path::new(".local/review").join(media::id());
    let mut pr = project::Project::new(root.clone())?;
    let (f, a) = codec::store(&root, &vec![[0.25; 2]; RATE * 3])?;
    pr.insert(f, a, false, 0)?;
    let (ctl, mut live) = Live::new(&pr.song, &pr.pool, 0, false)?;
    let mut app = App::new(std::ptr::null_mut(), root, pr);
    app.enter_workspace()?;
    let _tx = connect(&mut app, ctl.clone(), false);
    app.range = Some((4800, 14400));
    // 第一個區塊包含既有片頭的保護淡入，先逐樣本核對離線參考，再測非靜音區間。
    let reference=codec::mix(&app.pr.song,&app.pr.pool,MAIN)?;
    let mut buf=[[0.;2];480];
    live.process(0,&mut buf,&[]);
    assert_eq!(&buf[..],&reference[..480]);
    let mut cursor=480;
    let mut wraps=0;
    for i in 0..160 {
        if i == 15 || i == 85 {
            app.act(Act::Loop)?;
        }
        let clock = Instant::now();
        live.process(cursor, &mut buf, &[]);
        assert_eq!(&buf[..],&reference[cursor..cursor+480]);
        cursor += 480;
        if let Some((a, b)) = ctl.cycle() {
            if cursor >= b {
                cursor = a;
                live.rewind(a);
                wraps += 1;
            }
        }
        assert!(clock.elapsed() < Duration::from_millis(10));
        assert!(buf.iter().all(|f| f[0].abs() > 0.01));
        assert!(!app.active.as_ref().unwrap().stop.load(Acquire));
    }
    assert_eq!(wraps, 3);
    assert!(cursor > 14400 && !live.failed());
    live.stop()?;
    Ok(())
}
