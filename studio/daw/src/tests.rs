use super::*;
use std::{fs, sync::Arc, time::Instant};
fn work(name: &str) -> PathBuf {
    let dir = Path::new(".local").join(name).join(media::id());
    fs::create_dir_all(&dir).unwrap();
    dir
}
fn source(d: &Path, p: &mut Pool, s: &mut Song, data: &[Frame], voice: bool) -> usize {
    let key = media::id();
    media::write(&mut fs::File::create(d.join(&key)).unwrap(), data).unwrap();
    p.insert(
        key.clone(),
        Arc::new(Audio::new(media::Mapping::open(&d.join(&key)).unwrap())),
    );
    s.add(key, data.len(), voice, 0)
}
fn render(s: &Song, p: &Pool) -> Vec<Frame> {
    let mut g = Graph::new(s, p).unwrap();
    let mut a = vec![[0.; 2]; s.len()];
    let mut pos = g.prime(0);
    for b in a.chunks_mut(211) {
        g.render(pos, b);
        pos += b.len()
    }
    a
}
fn aux(s: &mut Song, kind: Kind) -> usize {
    let i = s.tracks.len();
    s.tracks.push(Track {
        kind,
        ..Track::new("匯流排".into())
    });
    i
}
#[test]
fn pdc_sidechain_sends() {
    let d = work("route");
    let mut p = Pool::new();
    let mut s = Song::default();
    let mut a = vec![[0.; 2]; 4096];
    a[777] = [1.; 2];
    source(&d, &mut p, &mut s, &a, false);
    let key = source(&d, &mut p, &mut s, &a, true);
    let group = aux(&mut s, Kind::Group);
    let ret = aux(&mut s, Kind::Return);
    let bus = aux(&mut s, Kind::Bus);
    s.tracks[0].output = Some(group);
    s.tracks[0].db = -6.;
    s.tracks[0].sends.push(SendTo {
        to: ret,
        pre: true,
        db: 0.,
    });
    s.tracks[group].output = Some(bus);
    s.tracks[ret].output = Some(bus);
    s.tracks[bus].key = Some(key);
    s.tracks[key].output = None;
    for (i, n) in [
        (0, 17),
        (key, 1053),
        (ret, 702),
        (group, 31),
        (bus, 128),
        (MAIN, 13),
    ] {
        s.tracks[i].fx.push(Insert::on(Effect::Delay(n)))
    }
    s.tracks[bus].fx.push(Insert::on(Effect::Duck(0.5)));
    s.tracks[MAIN].fx.push(Insert::on(Effect::Gain(-3.)));
    assert_eq!(Graph::new(&s, &p).unwrap().latency, 1194);
    for pre in [true, false] {
        s.tracks[0].sends[0].pre = pre;
        let scale = (gain(-6.) + if pre { 1. } else { gain(-6.) }) * 0.5 * gain(-3.);
        for (j, f) in render(&s, &p).iter().enumerate() {
            for k in 0..2 {
                assert!((f[k] - a[j][k] * scale).abs() < 1e-6, "{j}")
            }
        }
    }
    s.tracks[bus].output = Some(ret);
    assert!(Graph::new(&s, &p).is_err());
    s.tracks[bus].output = Some(MAIN);
    s.tracks[group].key = Some(bus);
    assert!(Graph::new(&s, &p).is_err());
}
#[test]
fn edit_and_reopen() {
    let d = work("edit");
    let mut p = Pool::new();
    let mut s = Song::default();
    source(&d, &mut p, &mut s, &vec![[0.75; 2]; 4800], false);
    let c = s.tracks[0].clips[0].clone();
    s.tracks[0].clips = vec![c.part(0, 2400), c.part(2400, 4800)];
    let a = render(&s, &p);
    assert_eq!(a[2399], [0.75; 2]);
    assert_eq!(a[2400], [0.75; 2]);
    assert!(a.windows(2).all(|w| (w[0][0] - w[1][0]).abs() < 0.008));
    s.tracks[0].clips[1].at -= 480;
    let a = render(&s, &p);
    assert!(a[1920..2400].iter().all(|v| (v[0] - 0.75).abs() < 1e-6));
    media::save(&d, &s).unwrap();
    let (t, q) = media::load(&d).unwrap();
    assert_eq!(s, t);
    assert_eq!(render(&t, &q), a);
}
#[test]
fn ten_minutes() {
    let dir = work("long");
    let mut song = Song::default();
    let mut pool = Pool::new();
    let n = RATE * 600;
    let block = (0..BLOCK)
        .map(|i| [0.01 + (i % 17) as f32 * 0.001; 2])
        .collect::<Vec<_>>();
    for i in 0..8 {
        let key = media::id();
        let mut file =
            std::io::BufWriter::with_capacity(1048576, fs::File::create(dir.join(&key)).unwrap());
        for _ in 0..n / BLOCK {
            media::write(&mut file, &block).unwrap()
        }
        drop(file);
        pool.insert(
            key.clone(),
            Arc::new(Audio::new(media::Mapping::open(&dir.join(&key)).unwrap())),
        );
        song.add(key, n, i > 0, 0);
    }
    let mut g = Graph::new(&song, &pool).unwrap();
    let mut a = [[0.; 2]; BLOCK];
    let begin = Instant::now();
    let mut worst = 0;
    let mut late = 0;
    let mut budget = 0f64;
    for at in (0..n).step_by(BLOCK) {
        let t = Instant::now();
        g.render(at, &mut a);
        let dt = t.elapsed();
        worst = worst.max(dt.as_micros());
        if dt.as_secs_f64() > BLOCK as f64 / RATE as f64 {
            late += 1
        }
        budget = (budget + dt.as_secs_f64() - BLOCK as f64 / RATE as f64).max(0.);
        assert!(budget < 0.1, "模擬 100 ms 預取耗盡");
        for i in 0..BLOCK {
            let f = (at + i).min(n - at - i - 1).min(95) as f32 / 95.;
            for k in 0..2 {
                assert!((a[i][k] - 8. * block[i][k] * f).abs() < 1e-6, "{}", at + i)
            }
        }
    }
    println!(
        "長專案 {} 幀，含比對 {:?}，最慢 {} µs，單區塊逾時 {} 次",
        n,
        begin.elapsed(),
        worst,
        late
    );
    drop(g);
    drop(pool);
    for c in song.tracks.iter().flat_map(|t| &t.clips) {
        fs::remove_file(dir.join(&c.file)).unwrap()
    }
}

#[test]
fn rates_and_lossless() {
    let d = work("formats");
    let mut p = Pool::new();
    let mut s = Song::default();
    for rate in [44100, 48000, 96000] {
        let path = d.join(format!("{rate}.wav"));
        let mut w = hound::WavWriter::create(
            &path,
            hound::WavSpec {
                channels: 1,
                sample_rate: rate,
                bits_per_sample: 16,
                sample_format: hound::SampleFormat::Int,
            },
        )
        .unwrap();
        for i in 0..rate {
            w.write_sample(if i == rate / 2 { 16000i16 } else { 0 })
                .unwrap()
        }
        w.finalize().unwrap();
        let a = codec::decode(&path).unwrap();
        assert_eq!(a.len(), RATE);
        assert_eq!(
            a.iter()
                .enumerate()
                .max_by(|x, y| x.1[0].total_cmp(&y.1[0]))
                .unwrap()
                .0,
            24000
        );
    }
    let a = (0..RATE * 2)
        .map(|i| [(i as f32 * 0.06).sin() * 0.05; 2])
        .collect::<Vec<_>>();
    source(&d, &mut p, &mut s, &a, false);
    let mut out = vec![];
    for name in ["a.wav", "a.flac"] {
        let path = d.join(name);
        println!("{}", codec::export(&s, &p, &path, MAIN, true).unwrap());
        let a = codec::decode(&path).unwrap();
        assert_eq!(a.len(), RATE * 2);
        let (l, peak) = codec::measure(&a).unwrap();
        assert!((l + 14.).abs() < 0.05);
        assert!(20. * peak.log10() <= -0.999);
        out.push(a);
    }
    assert_eq!(out[0], out[1]);
}
#[test]
fn journal_child() {
    if let Ok(dir) = std::env::var("COOK_CRASH_TEST") {
        let dir = Path::new(&dir);
        let key = media::id();
        media::atomic(
            &dir.join("record.json"),
            &serde_json::to_vec(&(key.clone(), 4800)).unwrap(),
        )
        .unwrap();
        let mut f = fs::File::create(dir.join(key)).unwrap();
        media::write(&mut f, &vec![[0.25; 2]; 48000]).unwrap();
        f.sync_data().unwrap();
        fs::write(dir.join("ready"), b"1").unwrap();
        std::thread::sleep(std::time::Duration::from_secs(20));
    }
}
#[test]
fn crash() {
    let d = work("crash");
    let mut s = Song::default();
    s.offset_ms = 25;
    media::save(&d, &s).unwrap();
    let mut child = std::process::Command::new(std::env::current_exe().unwrap())
        .args(["--exact", "tests::journal_child"])
        .env("COOK_CRASH_TEST", &d)
        .spawn()
        .unwrap();
    let t = Instant::now();
    while !d.join("ready").exists() && t.elapsed().as_secs() < 8 {
        std::thread::sleep(std::time::Duration::from_millis(10))
    }
    child.kill().unwrap();
    child.wait().unwrap();
    let (s, p) = media::load(&d).unwrap();
    assert_eq!(s.tracks[3].clips[0].at, 3600);
    assert_eq!(render(&s, &p)[4000], [0.25; 2]);
    assert_eq!(media::load(&d).unwrap().0, s);
}

#[test]
fn comp_freeze_undo_and_ripple() {
    let dir = work("takes");
    let mut pr = project::Project::new(dir.clone()).unwrap();
    for amp in [0.1, 0.2] {
        let (file, a) = codec::store(&dir, &vec![[amp; 2]; 48000]).unwrap();
        pr.insert(file, a, true, 0).unwrap();
    }
    let mut s = pr.song.clone();
    assert!(s.comp(3, 0, 0, 24000));
    assert!(s.comp(4, 0, 24000, 48000));
    s.tracks[1].fx.push(Insert::on(Effect::Gain(-6.)));
    pr.commit(s).unwrap();
    let a = render(&pr.song, &pr.pool);
    assert!((a[999][0] - 0.1 * gain(-6.)).abs() < 1e-6);
    assert!((a[32000][0] - 0.2 * gain(-6.)).abs() < 1e-6);
    pr.freeze(1).unwrap();
    let mut pr = project::Project::open(dir).unwrap();
    pr.freeze(1).unwrap();
    assert_eq!(render(&pr.song, &pr.pool), a);
    let mut s = pr.song.clone();
    s.ripple(5000, 6000);
    pr.commit(s).unwrap();
    assert_eq!(pr.song.len(), 47000);
    pr.undo(false).unwrap();
    assert_eq!(pr.song.len(), 48000);
    pr.undo(true).unwrap();
    assert_eq!(pr.song.len(), 47000);
}
#[test]
fn builtins() {
    let d = work("core");
    let mut s = Song::default();
    let mut p = Pool::new();
    source(&d, &mut p, &mut s, &vec![[0.15; 2]; 48000], false);
    for id in 1..=9 {
        let v = fx::params(id);
        assert!(!v.is_empty());
        s.tracks[0].fx.push(Insert::on(Effect::Core(
            id,
            v.iter().map(|p| p.3).collect(),
        )))
    }
    let a = render(&s, &p);
    assert!(a.as_flattened().iter().all(|v| v.is_finite()));
    assert!(a.as_flattened().iter().any(|v| v.abs() > 0.001));
    for f in &mut s.tracks[0].fx {
        f.bypass = true
    }
    let b = render(&s, &p);
    assert_eq!(b[200], [0.15; 2]);
    assert_ne!(a, b)
}

#[test]
fn simulated_recording() {
    let dir = work("mic");
    let mut pr = project::Project::new(dir.clone()).unwrap();
    pr.song.offset_ms = 10;
    pr.song.tracks[1].arm = true;
    pr.song.tracks[1].monitor = true;
    let a = vec![[0.45; 2]; RATE];
    let active = transport::Active::start(&pr, 4800, true, Default::default(), Some(a.clone()));
    let take = active
        .done
        .recv_timeout(std::time::Duration::from_secs(8))
        .unwrap()
        .unwrap()
        .unwrap();
    let t = pr.take(take).unwrap();
    assert_eq!(t, 1);
    assert_eq!(pr.song.tracks[t].clips[0].at, 4320);
    assert_eq!(&*pr.pool.values().next().unwrap().samples, a.as_slice());
    assert!(!dir.join("record.json").exists());
}

#[test]
fn level_automation_solo_click() {
    let dir = work("auto");
    let mut pool = Pool::new();
    let mut s = Song::default();
    source(&dir, &mut pool, &mut s, &vec![[0.5; 2]; 48000], false);
    source(&dir, &mut pool, &mut s, &vec![[0.35; 2]; 48000], true);
    s.tracks[0].solo = true;
    s.tracks[0].invert = true;
    s.tracks[0].pan = 1.;
    s.tracks[0].curve = vec![(0, 0.), (24000, -12.)];
    s.tracks[0].fx.push(Insert::on(Effect::Delay(1729)));
    let a = render(&s, &pool);
    assert_eq!(a[12000][0], 0.);
    assert!((a[12000][1] + 0.5 * gain(-6.)).abs() < 1e-6);
    let mut tick = click::Click::new(RATE as f64, vec![], 24000., 4, 0.1);
    let mut buf = [0.; 48000];
    tick.render(&mut buf, 0);
    assert!(buf[1] > 0. && buf[24001] > 0.);
    assert!(buf[2000..24000].iter().all(|&x| x == 0.));
}

#[test]
fn interface_flow_without_devices() {
    use ui::{Act, App, LEFT, ROW, TOP};
    let root = work("ui");
    let mut pr = project::Project::new(root.join("song")).unwrap();
    let a = (0..RATE * 6)
        .map(|f| [(f as f32 * 0.06).sin() * 0.2; 2])
        .collect::<Vec<_>>();
    let (file, data) = codec::store(&pr.dir, &a).unwrap();
    pr.insert(file, data, false, 0).unwrap();
    let take = transport::Active::start(&pr, 0, true, Default::default(), Some(a))
        .done
        .recv()
        .unwrap()
        .unwrap()
        .unwrap();
    pr.take(take).unwrap();
    let mut app = App::new(std::ptr::null_mut(), root, pr);
    app.spp = 240.;
    for (width, height, scale) in [(1280, 770, 1.), (1920, 1155, 1.5), (2560, 1540, 2.)] {
        let mut canvas = unsafe { surface::Surface::new(width, height, scale).unwrap() };
        app.draw(&mut canvas);
        assert_eq!(app.hit(90, 75), Some(Act::Import));
        assert_eq!(app.hit(230, 75), Some(Act::Record));
        assert_eq!(app.hit(LEFT + 10, TOP + 30), Some(Act::Wave(0, 0)));
    }
    let y = TOP + 2 * ROW + 40;
    app.down(LEFT + 100, y, true).unwrap();
    app.motion(LEFT + 400, y);
    app.up(LEFT + 400, y).unwrap();
    assert_eq!(app.range, Some((24000, 96000)));
    app.act(Act::Comp).unwrap();
    assert_eq!(app.pr.song.tracks[1].clips[0].len, 72000);
    app.act(Act::Undo).unwrap();
    assert!(app.pr.song.tracks[1].clips.is_empty());
    app.act(Act::Redo).unwrap();
    let mut canvas = unsafe { surface::Surface::new(1280, 770, 1.).unwrap() };
    app.draw(&mut canvas);
    let y = TOP + ROW + 42;
    app.down(LEFT + 125, y, false).unwrap();
    app.motion(LEFT + 150, y);
    app.up(LEFT + 150, y).unwrap();
    assert_eq!(app.pr.song.tracks[1].clips[0].at, 30000);
    assert_eq!(media::load(&app.pr.dir).unwrap().0, app.pr.song);
}
#[test]
fn missing_plugin_keeps_state() {
    let dir = work("missing");
    let mut song = Song::default();
    let mut pool = Pool::new();
    source(&dir, &mut pool, &mut song, &vec![[0.5; 2]; 12000], false);
    let dry = render(&song, &pool);
    song.tracks[0].fx.push(Insert::on(Effect::Vst(vst::State {
        name: "測試".into(),
        uid: "offline-missing".into(),
        params: vec![(1, "測試".into(), 0.4)],
        blob: vec![0, 1, 2, 3, 4],
        pitch_file:None,
        aux: true,
    })));
    media::save(&dir, &song).unwrap();
    let (loaded, a) = media::load(&dir).unwrap();
    assert_eq!(song, loaded);
    assert_eq!(dry, render(&loaded, &a));
    let project = project::Project::open(dir.clone()).unwrap();
    let mut app = ui::App::new(std::ptr::null_mut(), dir, project);
    let Effect::Vst(mut edit) = song.tracks[0].fx[0].effect.clone() else {
        unreachable!()
    };
    edit.uid.push('x');
    assert!(app.save_editor_state(0, 0, edit.clone()).is_err());
    edit.uid.pop();
    edit.blob = vec![1, 2, 3, 4];
    app.save_editor_state(0, 0, edit.clone()).unwrap();
    let (updated, _) = media::load(&app.pr.dir).unwrap();
    assert_eq!(updated.tracks[0].fx[0].effect, Effect::Vst(edit));
    app.act(ui::Act::Undo).unwrap();
    assert_eq!(app.pr.song, song);
}

#[test]
fn full_chain_is_reversible() {
    let root = work("whole");
    let mut pr = project::Project::new(root).unwrap();
    for style in 0..recipes::NAMES.len() {
        let mut s = pr.song.clone();
        s.whole_recipe(1, style).unwrap();
        assert_eq!(s.tracks[0].key, Some(1));
        assert_eq!(s.tracks[MAIN].fx.len(), 1);
        let old = s.clone();
        s.whole_recipe(1, style).unwrap();
        assert_eq!(s, old);
        pr.commit(s).unwrap();
        pr.undo(false).unwrap();
        assert_eq!(pr.song, Song::default())
    }
}

#[test]
fn automated_insert_after_delay() {
    let mut song = Song::default();
    let mut pool = Pool::new();
    let dir = work("automation");
    source(&dir, &mut pool, &mut song, &vec![[0.25; 2]; RATE], false);
    let mut slot = Insert::on(Effect::Core(0, vec![0.]));
    slot.automation
        .insert(0, vec![(0, 0.), (12000, -6.), (24000, 0.)]);
    song.tracks[0].fx = vec![Insert::on(Effect::Delay(77)), slot];
    let mut graph = Graph::new(&song, &pool).unwrap();
    let pos = graph.prime(0);
    let mut a = vec![[0.; 2]; 24048];
    for (i, b) in a.chunks_mut(48).enumerate() {
        graph.render(pos + i * 48, b)
    }
    assert!((a[12000][0] - gain(-6.) * 0.25).abs() < 1e-6);
    assert_eq!(a[24000][0], 0.25);
    song.ripple(1000, 2000);
    assert_eq!(song.tracks[0].fx[1].automation[&0][1].0, 11000);
}

#[test]
fn streaming_rate_nonuniform_blocks() {
    for (src, dst) in [
        (44100, 48000),
        (48000, 44100),
        (96000, 48000),
        (48000, 96000),
        (48000, 48000),
        (88200, 48000),
    ] {
        let mut data = vec![[0.; 2]; src + 137];
        data[src / 2] = [0.5, -0.5];
        let mut r = rate::Rate::new(src, dst).unwrap();
        let mut out = vec![];
        let mut buf = vec![];
        for b in data.chunks(317) {
            r.convert(b, false, &mut buf).unwrap();
            out.extend_from_slice(&buf)
        }
        r.convert(&[], true, &mut buf).unwrap();
        out.extend_from_slice(&buf);
        assert_eq!(out.len(), (data.len() * dst + src / 2) / src);
        assert_eq!(
            out.iter()
                .enumerate()
                .max_by(|x, y| x.1[0].total_cmp(&y.1[0]))
                .unwrap()
                .0,
            dst / 2
        );
        assert!(out.iter().all(|f| (f[0] + f[1]).abs() < 1e-6));
    }
}

#[test]
fn zeroed_project_recovers_previous_and_preserves_evidence() {
    let dir = work("backup");
    let mut song = Song::default();
    let mut pool = Pool::new();
    source(&dir, &mut pool, &mut song, &vec![[0.12; 2]; RATE], false);
    media::save(&dir, &song).unwrap();
    let mut edit = song.clone();
    edit.bpm = 154;
    media::save(&dir, &edit).unwrap();
    fs::write(dir.join("song.cook"), [0u8; 512]).unwrap();
    let (restored, p) = media::load(&dir).unwrap();
    assert_eq!(restored, song);
    assert_eq!(render(&restored, &p), render(&song, &pool));
    assert!(fs::read_dir(&dir).unwrap().any(|f| f
        .unwrap()
        .path()
        .extension()
        .is_some_and(|s| s == "damaged")));
    assert_eq!(media::load(&dir).unwrap().0, song)
}

#[test]
fn solo_respects_sidechain_and_parallel_paths() {
    let d = work("solo");
    let mut p = Pool::new();
    let mut s = Song::default();
    source(&d, &mut p, &mut s, &vec![[0.5; 2]; RATE], false);
    let key = source(&d, &mut p, &mut s, &vec![[0.25; 2]; RATE], true);
    s.tracks[0].key = Some(key);
    s.tracks[0].fx.push(Insert::on(Effect::Duck(1.)));
    s.tracks[0].solo = true;
    assert_eq!(render(&s, &p)[500], [0.375; 2]);
    s.tracks[0].solo = false;
    s.tracks[key].solo = true;
    assert_eq!(render(&s, &p)[500], [0.25; 2]);
    let ret = aux(&mut s, Kind::Return);
    s.tracks[0].sends.push(SendTo {
        to: ret,
        pre: false,
        db: 0.,
    });
    s.tracks[key].solo = false;
    s.tracks[ret].solo = true;
    assert_eq!(render(&s, &p)[500], [0.375; 2]);
}
#[test]
fn freeze_keeps_exact_edges() {
    let dir = work("frozen");
    let mut pr = project::Project::new(dir).unwrap();
    let (file, a) = codec::store(&pr.dir, &vec![[0.5; 2]; RATE]).unwrap();
    let t = pr.insert(file, a, false, 0).unwrap();
    pr.song.tracks[t].fx.push(Insert::on(Effect::Gain(-6.)));
    let before = render(&pr.song, &pr.pool);
    pr.freeze(t).unwrap();
    assert_eq!(render(&pr.song, &pr.pool), before);
}

#[test]
fn first_cover_to_file() {
    use offline::finish;
    use ui::Act;
    let press = |app: &mut ui::App, a| offline::press(app, a).unwrap();
    let dir = work("first-cover").join("run");
    let (mut app, mut canvas) = offline::run(dir.clone()).unwrap();
    assert!(offline::run(dir.clone()).is_err());
    app.draw(&mut canvas);
    press(&mut app, Act::Route);
    app.draw(&mut canvas);
    press(&mut app, Act::CreatePath(Kind::Group));
    assert_eq!(app.pr.song.tracks[3].output, Some(4));
    assert_eq!(app.pr.song.tracks[4].output, Some(MAIN));
    app.draw(&mut canvas);
    press(&mut app, Act::CreatePath(Kind::Return));
    assert_eq!(app.pr.song.tracks[3].sends[0].to, 5);
    assert_eq!(app.pr.song.tracks[5].kind, Kind::Return);
    assert!(matches!(&app.pr.song.tracks[5].fx[0].effect,Effect::Core(8,v) if v[2]==100.));
    app.dismiss();
    app.draw(&mut canvas);
    assert!(app.hits.iter().any(|(_, a)| *a == Act::LoadVst));
    app.scan(dir.join("missing.vst3"), 3, None);
    assert!(app.busy.is_some());
    assert!(finish(&mut app)
        .unwrap_err()
        .to_string()
        .contains("VST3 掃描失敗"));
    let backup = fs::read(app.pr.dir.join("before-vst.cook.bak")).unwrap();
    assert_eq!(
        serde_json::from_slice::<Song>(&backup).unwrap(),
        app.pr.song
    );
    let (song, pool) = media::load(&app.pr.dir).unwrap();
    assert_eq!(song, app.pr.song);
    assert!(codec::mix(&song, &pool, MAIN)
        .unwrap()
        .as_flattened()
        .iter()
        .all(|v| v.is_finite()));
}
