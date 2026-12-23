use super::*;
use std::{
    collections::BTreeMap,
    fs,
    sync::{
        atomic::{AtomicBool, Ordering::Relaxed},
        Arc, LazyLock, Mutex,
    },
    thread,
    time::{Duration, Instant},
};
static ON: AtomicBool = AtomicBool::new(false);
static DATA: LazyLock<Mutex<BTreeMap<String, Vec<f64>>>> = LazyLock::new(Default::default);
pub fn log(k: &str, t: Instant) {
    if ON.load(Relaxed) {
        sample(k, t.elapsed().as_secs_f64() * 1000.)
    }
}
fn sample(k: &str, x: f64) {
    DATA.lock().unwrap().entry(k.into()).or_default().push(x)
}
fn reset() {
    DATA.lock().unwrap().clear();
    ON.store(true, Relaxed)
}
fn report(tag: &str) {
    ON.store(false, Relaxed);
    for (k, v) in DATA.lock().unwrap().iter_mut() {
        v.sort_by(f64::total_cmp);
        let n = v.len();
        if k == "commit" {
            println!("commit_samples {tag} {v:?}");
        }
        println!(
            "stat {tag} {k} {n} {:.5} {:.5} {:.5} min={:.5}",
            v.iter().sum::<f64>() / n as f64,
            v[(n * 99).div_ceil(100) - 1],
            v[n - 1],
            v[0]
        );
    }
}
pub(crate) const NAMES: [&str; 10] = [
    "Vocal Squeezer",
    "Tone Barber",
    "Snake Silencer",
    "Click Zapper",
    "Room Shaver",
    "Volume Babysitter",
    "Space Inflater",
    "Loudness Bouncer",
    "Pitch Rescuer",
    "Pitch Magnet",
];
pub(crate) fn setup(n: usize, tracks: usize) -> Res<project::Project> {
    let mut p = project::Project::new(Path::new(".local/perf").join(media::id()))?;
    let mut fx = vec![];
    for name in NAMES.iter().take(n) {
        fx.push(Insert::on(Effect::Vst(vst::fixture(name)?)))
    }
    let key = media::id();
    let path = p.dir.join(&key);
    let audio: Vec<Frame> = (0..RATE * 17)
        .map(|i| {
            let t = i as f32 / 48000.;
            let x = (t * 1382. + (t * 31.).sin() * 2.).sin() * 0.21
                + (t * 4150.).sin() * 0.06
                + ((i as u32).wrapping_mul(2654435761) >> 16) as f32 * 0.0000003
                - 0.01;
            [x, x * 0.91]
        })
        .collect();
    media::write(&mut fs::File::create(&path)?, &audio)?;
    p.pool.insert(
        key.clone(),
        Arc::new(Audio::new(media::Mapping::open(&path)?)),
    );
    for _ in 0..tracks {
        let i = p.song.add(key.clone(), audio.len(), false, 0);
        p.song.tracks[i].fx = fx.iter().cycle().take(n).cloned().collect()
    }
    Ok(p)
}
fn wait(t: Instant, i: usize) {
    if let Some(d) =
        Duration::from_secs_f64((i + 1) as f64 * 512. / 48000.).checked_sub(t.elapsed())
    {
        thread::sleep(d)
    }
}
fn change(s: &mut Song, x: f64) {
    let Effect::Vst(v) = &mut s.tracks[0].fx[0].effect else {
        panic!()
    };
    v.params[0].2 = x;
}
fn gestures(kind: &str) -> Res<()> {
    let mut p = setup(8, 1)?;
    let (ctl, mut g) = transport::Live::new(&p.song, &p.pool, 0, false)?;
    let mut out = [[0.; 2]; 512];
    let mut pending = BTreeMap::new();
    let mut revision = 0;
    let mut late = 0;
    reset();
    let start = Instant::now();
    let mut sent = 0;
    let drag = kind == "drag";
    for i in 0..500 {
        if if drag {
            i < 282 && i % 3 == 0
        } else {
            sent < 10 && pending.is_empty()
        } {
            if drag {
                change(&mut p.song, 0.01 + sent as f64 / 100.)
            } else if kind == "volume" {
                p.song.tracks[0].db = -(sent as f32) - 1.
            } else {
                p.song.tracks[0].fx[0].bypass = sent % 2 == 0
            }
            let at = Instant::now();
            pending.insert(ctl.update(&p.song, &p.pool), at);
            sent += 1;
        }
        let t = Instant::now();
        g.process(i * 512, &mut out, &[]);
        late += usize::from(t.elapsed().as_secs_f64() > 512. / 48000.);
        log("block", t);
        if g.revision() != revision {
            revision = g.revision();
            let at = pending[&revision];
            log("apply", at);
            if !drag {
                println!("{kind} {sent} {:?}", at.elapsed())
            }
            pending.retain(|&k, _| k > revision)
        }
        if sent == if drag { 94 } else { 10 } && pending.is_empty() {
            break;
        }
        wait(start, i)
    }
    println!("{kind} sent={sent} last={revision} late={late}");
    report(kind);
    assert_eq!(revision, sent as u64);
    Ok(())
}
fn save(n: usize) -> Res<()> {
    let p = setup(n, 1)?;
    let mut app = ui::App::new(std::ptr::null_mut(), p.dir.clone(), p);
    let (control, _engine) = transport::Live::new(&app.pr.song, &app.pr.pool, 0, false)?;
    transport::attach_perf(&mut app, control);
    reset();
    for _ in 0..50 {
        let mut s = app.pr.song.clone();
        let a = &mut s.tracks[0].fx[0];
        a.bypass = !a.bypass;
        let t = Instant::now();
        app.commit_mix(s)?;
        log("commit", t)
    }
    report(&format!("save{n}"));
    Ok(())
}
fn jumps(n: usize, tracks: usize, count: usize) -> Res<()> {
    let p = setup(n, tracks)?;
    let (_, mut g) = transport::Live::new(&p.song, &p.pool, 0, false)?;
    let mut out = [[0.; 2]; 512];
    let mut late = 0;
    let mut missing = 0;
    let mut capped = 0;
    reset();
    for i in 0..count {
        let pos = (i * 7919) % 380000;
        let reserve = g.reserve(RATE);
        capped += usize::from(reserve + 1200 > 5760);
        let water = 1200.max((reserve + 240).min(5760));
        let start = Instant::now();
        let mut worst = 0.;
        g.rewind_begin(pos);
        loop {
            let t = Instant::now();
            let done = g.prime_step();
            let ms = t.elapsed().as_secs_f64() * 1000.;
            worst = f64::max(worst, ms);
            sample("call", ms);
            if done {
                break;
            }
        }
        log("prime", start);
        let t = Instant::now();
        g.process(pos, &mut out, &[]);
        let ms = t.elapsed().as_secs_f64() * 1000.;
        sample("call", ms);
        worst = worst.max(ms);
        let elapsed = start.elapsed().as_secs_f64() * 1000.;
        sample("ready", elapsed);
        late += usize::from(worst > 512. / 48.);
        sample("worst", worst);
        sample("water", water as f64 / 48. - elapsed);
        sample(
            "loop_water",
            (1200 + reserve).min(5760) as f64 / 48. - elapsed,
        );
        missing += ((elapsed * 48. - water as f64).max(0.)).ceil() as usize;
    }
    println!("jump n={n} tracks={tracks} late={late} missing={missing} capped={capped}");
    report(&format!("jump{n}x{tracks}"));
    Ok(())
}
#[test]
fn parameters() -> Res<()> {
    for name in &NAMES[..8] {
        let state = vst::fixture(name)?;
        let mut a = vst::Host::open(&state, false)?.unwrap();
        let mut b = vst::Host::open(&state, false)?.unwrap();
        let latency = a.latency;
        for &(id, _, _) in &state.params {
            for value in [0., 0.5, 1.] {
                a.set_live(id, value);
                b.set(id, value as f32);
                for _ in 0..4 {
                    let mut x = [[0.2, -0.1]; 512];
                    let mut y = x;
                    a.run(&mut x, &[]);
                    b.run(&mut y, &[]);
                    assert!(!a.failed && !b.failed, "{name} {id}");
                    assert_eq!(a.actual_latency(), latency);
                    assert_eq!(x, y);
                    assert!(x.iter().flatten().all(|v| v.is_finite()));
                }
            }
        }
        println!("checked {name} {}", state.params.len());
    }
    Ok(())
}

#[test]
fn benchmark() -> Res<()> {
    let Ok(which) = std::env::var("PERF") else {
        return Ok(());
    };
    for i in 0..3 {
        println!("round {i}");
        if which.contains('d') {
            gestures("drag")?
        }
        if which.contains('b') {
            gestures("bypass")?;
            gestures("volume")?
        }
        if which.contains('j') {
            for k in 1..=3 {
                jumps(8, k, if k == 1 { 300 } else { 50 })?
            }
            jumps(9, 1, 300)?
        }
        if which.contains('s') {
            for n in [1, 8, 24] {
                save(n)?
            }
        }
    }
    Ok(())
}
#[test]
fn bypass_alignment() -> Res<()> {
    for n in [1, 8] {
        let index = if n == 8 && std::env::var_os("FIRST_BYPASS").is_none() {
            7
        } else {
            0
        };
        let mut p = setup(8, 1)?;
        if n == 1 {
            p.song.tracks[0].fx = vec![p.song.tracks[0].fx[4].clone()]
        }
        let mut a = Graph::new(&p.song, &p.pool)?;
        let mut pos = a.prime(0);
        let mut dry = p.song.clone();
        dry.tracks[0].fx.remove(index);
        let mut b = Graph::new(&dry, &p.pool)?;
        let mut refpos = b.prime(0);
        let mut diff = 0f32;
        let mut step = [0f32; 2];
        let mut last = 0.;
        for i in 0..210 {
            if i == 8 {
                p.song.tracks[0].fx[index].bypass = true;
                a.controls(&p.song, false)
            }
            let mut x = [[0.; 2]; 512];
            let mut y = x;
            a.render(pos, &mut x);
            b.render(refpos, &mut y);
            assert!(!a.plugin_error && !b.plugin_error);
            for (j, (v, w)) in x.iter().zip(y).enumerate() {
                let k = usize::from(i == 8);
                if i >= 2 {
                    step[k] = step[k].max((v[0] - last).abs())
                }
                last = v[0];
                if i * 512 + j >= 4096 + if n == 1 { 480 } else { RATE } {
                    for c in 0..2 {
                        diff = diff.max((v[c] - w[c]).abs())
                    }
                }
            }
            pos += 512;
            refpos += 512;
        }
        println!("alignment {n} index={index} diff={diff} steps={step:?}");
        assert!(diff <= if n == 1 { 0. } else { 1e-5 });
        assert!(step[1] <= step[0] * 1.2);
    }
    Ok(())
}
#[test]
fn split_continuity() -> Res<()> {
    let mut p = setup(8, 1)?;
    let slot = &mut p.song.tracks[0].fx[0];
    let Effect::Vst(s) = &slot.effect else {
        panic!()
    };
    slot.automation
        .insert(s.params[0].0, vec![(0, 0.12), (160000, 0.89)]);
    let mut a = Graph::new(&p.song, &p.pool)?;
    let mut b = Graph::new(&p.song, &p.pool)?;
    for i in 0..20 {
        let pos = if i % 2 == 0 { 4096 } else { 8192 };
        a.rewind(pos);
        b.rewind_begin(pos);
        while !b.prime_step() {}
        for j in 0..10 {
            let mut x = [[0.; 2]; 512];
            let mut y = x;
            a.render(pos + a.latency + j * 512, &mut x);
            b.render(pos + b.latency + j * 512, &mut y);
            assert_eq!(x, y);
            assert!(!a.plugin_error && !b.plugin_error)
        }
    }
    Ok(())
}
#[test]
fn reorder_cost() -> Res<()> {
    if std::env::var_os("PERF_ORDER").is_none() {
        return Ok(());
    }
    let mut p = setup(8, 1)?;
    let (ctl, mut g) = transport::Live::new(&p.song, &p.pool, 0, false)?;
    let mut out = [[0.; 2]; 512];
    let mut cursor = 0;
    let resources = || {
        use windows_sys::Win32::System::Threading::{GetCurrentProcess, GetProcessHandleCount};
        let mut handles = 0;
        unsafe { GetProcessHandleCount(GetCurrentProcess(), &mut handles) };
        (crate::realtime_check::memory().unwrap().1, handles)
    };
    let base = resources();
    println!("base {base:?}");
    reset();
    for i in 0..200 {
        p.song.tracks[0].fx.rotate_left(1);
        let t = Instant::now();
        let rev = ctl.update(&p.song, &p.pool);
        while g.revision() != rev {
            g.process(cursor, &mut out, &[]);
            cursor += 512;
            if cursor >= RATE * 9 {
                cursor = 0;
                g.rewind(0)
            }
            if g.revision() != rev {
                thread::sleep(Duration::from_millis(9))
            }
            assert!(t.elapsed().as_secs() < 4);
        }
        log(if i == 0 { "cold" } else { "hot" }, t);
        if i == 0 || i % 10 == 9 {
            let m = resources();
            println!("order {i} {m:?}");
            assert!(m.0 < base.0 + 150 * 1024 * 1024)
        }
    }
    report("reorder");
    Ok(())
}
#[test]
fn steady() -> Res<()> {
    if std::env::var_os("PERF_STEADY").is_none() {
        return Ok(());
    }
    let p = setup(8, 1)?;
    for _ in 0..3 {
        let (_ctl, mut g) = transport::Live::new(&p.song, &p.pool, 0, false)?;
        let mut out = [[0.; 2]; 512];
        let mut late = 0;
        let start = Instant::now();
        reset();
        for i in 0..1400 {
            let t = Instant::now();
            g.process(i * 512, &mut out, &[]);
            if i >= 200 {
                late += usize::from(t.elapsed().as_secs_f64() > 512. / 48000.);
                log("block", t)
            }
            wait(start, i)
        }
        report("steady");
        println!("steady late={late}");
    }
    Ok(())
}
#[test]
fn controls_are_realtime() -> Res<()> {
    let mut p = setup(8, 1)?;
    let mut g = Graph::new(&p.song, &p.pool)?;
    let mut pos = g.prime(0);
    let initial = p.song.clone();
    for i in 0..10 {
        change(&mut p.song, 0.15 + i as f64 * 0.05);
        p.song.tracks[0].fx[4].bypass = i % 2 == 0;
        let mut out = [[0.; 2]; 240];
        let count = vst::allocation_count(|| {
            g.controls(&p.song, false);
            g.render(pos, &mut out);
        });
        assert_eq!(count, 0);
        assert!(!g.plugin_error && out.iter().flatten().all(|x| x.is_finite() && x.abs() < 2.));
        pos += out.len();
    }
    g.controls(&initial, false);
    g.rewind(0);
    assert!(!g.plugin_error);
    Ok(())
}
