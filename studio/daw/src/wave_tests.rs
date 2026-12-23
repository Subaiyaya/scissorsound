use super::*;
use ui::App;
#[test]
fn record_returns_to_punch_in() -> Res<()> {
    let dir = Path::new(".local/wave1/tests").join(media::id());
    let mut app = App::new(
        std::ptr::null_mut(),
        dir.clone(),
        project::Project::new(dir)?,
    );
    app.at = RATE * 30;
    app.left = RATE * 28;
    app.spp = 125.;
    app.active = Some(Active::start(
        &app.pr,
        app.at,
        true,
        Options::default(),
        Some(vec![[0.125; 2]; RATE * 5]),
    ));
    let now = Instant::now();
    while app.active.is_some() {
        app.tick()?;
        assert!(now.elapsed() < Duration::from_secs(10));
        thread::sleep(Duration::from_millis(5))
    }
    assert_eq!((app.at, app.left, app.spp), (RATE * 30, RATE * 28, 125.));
    assert!(app.clip.is_some());
    Ok(())
}
#[test]
fn seek_while_playing() {
    let ctl = Control::new();
    let start = Instant::now();
    ctl.seek(8 * RATE);
    assert_eq!(ctl.take_seek(), Some(8 * RATE));
    assert!(start.elapsed() < Duration::from_millis(60));
    let mut buf = [[0.25; 2]; BLOCK];
    let mut remaining = RATE / 200;
    fade_in(&mut buf, &mut remaining);
    assert_eq!(&buf[RATE / 200..], &[[0.25; 2]; BLOCK - RATE / 200]);
}
#[test]
fn seek_has_no_click() {
    let mut data = [[0.; 2]; BLOCK];
    for (i, v) in data.iter_mut().enumerate() {
        *v = [(i as f32 * 0.057 + 1.7).sin(); 2]
    }
    let diff = |a: &[Frame]| {
        a.windows(2)
            .map(|w| (w[0][0] - w[1][0]).abs())
            .fold(0., f32::max)
    };
    let d = diff(&data);
    let mut n = RATE / 200;
    fade_in(&mut data, &mut n);
    assert_eq!(data[0][0], 0.);
    assert!(diff(&data) <= 1.2 * d);
}
#[test]
fn loop_toggle_live() {
    let ctl = Control::new();
    for v in [Some((RATE, RATE * 3)), None] {
        ctl.set_cycle(v);
        assert_eq!(ctl.cycle(), v);
    }
}
#[test]
fn seek_engine_matches_offline() -> Res<()> {
    let root = Path::new(".local/wave1/tests").join(media::id());
    let mut pr = project::Project::new(root)?;
    let samples: Vec<_> = (0..RATE * 10)
        .map(|i| [(i as f32 * 0.055).sin() * 0.25; 2])
        .collect();
    let (key, a) = codec::store(&pr.dir, &samples)?;
    pr.insert(key, a, false, 0)?;
    let expected = codec::mix(&pr.song, &pr.pool, MAIN)?;
    let (control, mut live) = Live::new(&pr.song, &pr.pool, 0, false)?;
    let mut buf = [[0.; 2]; BLOCK];
    let mut pos = 0;
    while pos < 2 * RATE {
        let n = (2 * RATE - pos).min(BLOCK);
        live.process(pos, &mut buf[..n], &[]);
        pos += n;
    }
    let start = Instant::now();
    control.seek(8 * RATE);
    pos = control.take_seek().unwrap();
    live.rewind(pos);
    let mut n = RATE / 200;
    for _ in 0..8 {
        live.process(pos, &mut buf, &[]);
        let skip = n;
        fade_in(&mut buf, &mut n);
        if skip > 0 {
            assert!(start.elapsed() < Duration::from_millis(60));
        }
        assert_eq!(&buf[skip..], &expected[pos + skip..pos + BLOCK]);
        pos += BLOCK;
    }
    live.stop()?;
    Ok(())
}
#[test]
fn queued_old_audio_is_discarded() {
    let (mut tx, recv) = RingBuffer::new(4000);
    let mut out = io::Output {
        recv,
        epoch: Default::default(),
        seen: 0,
        last: [0.; 2],
        tail: 0,
        fade_len: 240,
        pair: 0,
        beat: Default::default(),
        failed: Default::default(),
        ending: Default::default(),
        errors: Default::default(),
    };
    tx.push((0, [0.25; 2])).unwrap();
    assert_eq!(out.read(), Some([0.25; 2]));
    for _ in 0..1200 {
        tx.push((0, [-0.75; 2])).unwrap();
    }
    out.epoch.store(1, Release);
    let mut next = [[0.125; 2]; BLOCK];
    let mut fade = 240;
    fade_in(&mut next, &mut fade);
    for x in next {
        tx.push((1, x)).unwrap()
    }
    let mut prev = 0.25;
    for i in 0..240 + BLOCK {
        let v = out.read().unwrap()[0];
        assert!((v - prev).abs() <= 0.25 / 240. + 1e-6);
        if i >= 480 {
            assert_eq!(v, 0.125)
        }
        prev = v;
    }
    assert_eq!(out.read(), None);
}
