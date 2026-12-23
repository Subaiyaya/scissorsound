// SPDX-License-Identifier: AGPL-3.0-only
use super::*;
use std::time::{Duration, Instant};

#[test]
fn magnet_budget() -> Res<()> {
    assert!(
        suite::installed("Pitch Magnet"),
        "{:?}",
        suite::path("Pitch Magnet")
    );
    let state = fixture("Pitch Magnet")?;
    assert_eq!(state.uid, "ABCDEF019182FAEB4376746C43743039");
    assert!(!state.blob.is_empty());
    let mut passed = true;
    for block in [512, 64] {
        for (freq, pitch) in [(224., None), (224., Some(7.)), (65., Some(12.))] {
            let mut h = Host::open(&state, false)?.unwrap();
            assert_eq!(h.latency, 480);
            let param = |k: &str| state.params.iter().find(|p| p.1 == k).unwrap().0;
            if let Some(st) = pitch {
                h.set_live(param("移調開關"), 1.);
                h.set_live(param("移調"), (st + 12.) / 24.);
                h.set_live(param("共振峰"), 0.75);
            }
            let mut times = vec![];
            let mut buf = vec![[0.; 2]; block];
            for i in 0..(30 * 48000usize).div_ceil(block) {
                for (j, x) in buf.iter_mut().enumerate() {
                    let t = (i * block + j) as f32 * std::f32::consts::TAU * freq / 48000.;
                    *x = [0.2 * t.sin() + 0.1 * (2. * t).sin(); 2];
                }
                let start = Instant::now();
                h.run(&mut buf, &[]);
                times.push(start.elapsed().as_secs_f64() * 1e3);
                assert!(!h.failed && buf.iter().flatten().all(|x| x.is_finite()));
            }
            times.sort_by(f64::total_cmp);
            let avg = times.iter().sum::<f64>() / times.len() as f64;
            let p99 = times[(times.len() * 99).div_ceil(100) - 1];
            let late = times.iter().filter(|v| **v > block as f64 / 48.).count();
            println!("B {block} {freq} {pitch:?} avg={avg:.5} p99={p99:.5} late={late}");
            passed &= if block == 512 {
                avg <= 1.5 && p99 <= 2.5
            } else {
                p99 <= 0.3 && late == 0
            };
        }
    }
    assert!(passed);
    Ok(())
}

#[test]
fn magnet_chain() -> Res<()> {
    if std::env::var_os("MAGNET_CHAIN").is_none() {
        return Ok(());
    }
    let mut chain = vec![];
    for name in crate::perf::NAMES[..8]
        .iter()
        .copied()
        .chain(["Pitch Magnet"])
    {
        chain.push(Host::open(&fixture(name)?, false)?.unwrap());
    }
    let mut baseline = 0;
    for count in [8, 9] {
        let start = Instant::now();
        let mut late = 0;
        for i in 0..5625 {
            let mut buf = std::array::from_fn::<_, 512, _>(|j| {
                [0.2 * ((i * 512 + j) as f32 * 0.029).sin(); 2]
            });
            let tick = Instant::now();
            for h in &mut chain[..count] {
                h.run(&mut buf, &[]);
                assert!(!h.failed);
            }
            late += usize::from(tick.elapsed().as_secs_f64() > 512. / 48000.);
            std::thread::sleep(
                Duration::from_secs_f64((i + 1) as f64 * 512. / 48000.)
                    .saturating_sub(start.elapsed()),
            );
        }
        println!("B5 {count} late={late}");
        if count == 8 {
            baseline = late
        } else {
            assert!(late <= baseline)
        }
    }
    Ok(())
}

#[test]
fn magnet_bypass() -> Res<()> {
    let state = fixture("Pitch Magnet")?;
    let mut host = Host::open(&state, false)?.unwrap();
    let id = state.params.iter().find(|p| p.1 == "旁通").unwrap().0;
    let mut prev = [[0.; 2]; 480];
    let mut wet = [0f32; 2];
    for i in 0..180 {
        if i == 60 || i == 120 {
            host.set_live(id, if i == 60 { 1. } else { 0. });
        }
        let input =
            std::array::from_fn::<_, 480, _>(|j| [0.2 * ((i * 480 + j) as f32 * 0.0294).sin(); 2]);
        let mut buf = input;
        host.run(&mut buf, &[]);
        assert!(!host.failed);
        if i == 60 {
            assert_eq!(&buf[241..], &prev[241..]);
        }
        if (61..120).contains(&i) {
            assert_eq!(buf, prev);
        }
        if (20..60).contains(&i) || i >= 130 {
            let n = usize::from(i >= 130);
            for (x, y) in buf.iter().zip(prev) {
                wet[n] = wet[n].max((x[0] - y[0]).abs());
            }
        }
        prev = input;
    }
    println!("magnet bypass after 241 samples difference 0, wet {wet:?}");
    assert!(wet.iter().all(|x| *x > 0.01));
    Ok(())
}
