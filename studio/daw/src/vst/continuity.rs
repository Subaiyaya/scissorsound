//! 在指定工程副本比對離線圖、即時引擎和跳位，不建立裝置。只載入明列的自家模組。
use super::*;
#[test]
#[ignore = "需提供獨立工程副本、測試模組與輸出資料夾"]
fn pitch_continuity() -> Res<()> {
    let source = PathBuf::from(std::env::var_os("PITCH_COPY").ok_or("需要工程副本")?);
    let dst = PathBuf::from(std::env::var_os("PITCH_OUT").ok_or("缺少輸出路徑")?);
    fs::create_dir_all(&dst)?;
    let (mut song, pool) = media::load(&source)?;
    let path = PathBuf::from(std::env::var_os("PITCH_MODULE").ok_or("缺少外掛路徑")?);
    let state = scan(&path, &dst)?;
    assert_eq!(state.uid, suite::PITCH_UID);
    for name in ["Snake Silencer", "Loudness Bouncer"] {
        let found = scan(&suite::path(name), &dst)?;
        assert_eq!(found.name, name);
    }
    let mut hit = false;
    for t in &mut song.tracks {
        t.arm = false;
        t.monitor = false;
        for slot in &t.fx {
            if let Effect::Vst(s) = &slot.effect {
                if s.uid == suite::PITCH_UID && s.pitch_file.is_some() {
                    hit = true
                }
            }
        }
    }
    assert!(hit);
    let n = song.len();
    for full in [true, false] {
        if !full {
            song.tracks[MAIN].fx.clear();
        }
        let mut graph = Graph::new(&song, &pool)?;
        let mut cursor = graph.prime(0);
        let mut reference = vec![[0.; 2]; n];
        for buf in reference.chunks_mut(337) {
            graph.render(cursor, buf);
            cursor += buf.len();
        }
        graph.stop();
        assert!(!graph.plugin_error);
        let save = |name: &str, data: &[Frame]| -> Res<()> {
            let mut f = fs::File::create(dst.join(format!("{full}-{name}.pcm")))?;
            media::write(&mut f, data)
        };
        save("offline", &reference)?;
        for size in [64, 127, 256, 512, 1024] {
            let (_, mut live) = transport::Live::new(&song, &pool, 0, false)?;
            let mut out = vec![[0.; 2]; n];
            let mut worst = Duration::ZERO;
            let mut late = 0;
            let mut durations = vec![];
            for (i, buf) in out.chunks_mut(size).enumerate() {
                let begin = Instant::now();
                live.process(i * size, buf, &[]);
                let elapsed = begin.elapsed();
                durations.push(elapsed);
                worst = worst.max(elapsed);
                if elapsed.as_secs_f64() > size as f64 / RATE as f64 {
                    late += 1
                }
            }
            live.stop()?;
            durations.sort();
            let diff = |a: &[Frame], b: &[Frame]| {
                a.iter()
                    .flatten()
                    .zip(b.iter().flatten())
                    .map(|(x, y)| {
                        assert!(x.is_finite() && y.is_finite());
                        (x - y).abs()
                    })
                    .fold(0f32, f32::max)
            };
            let peak = diff(&out, &reference);
            println!(
                "full={full} size={size} peak={peak} p99_us={} max_us={} late={late}/{}",
                durations[durations.len() * 99 / 100].as_micros(),
                worst.as_micros(),
                durations.len()
            );
            assert!(peak < 1e-5);
            if size == 127 {
                save("live", &out)?;
            }
            if !full {
                for at in [105007, 310211, 105007] {
                    live.rewind(at);
                    live.process(at, &mut out[..48000], &[]);
                    assert!(diff(&out[..48000], &reference[at..at + 48000]) < 1e-5);
                    if size == 127 {
                        save(&format!("seek-{at}"), &out[..48000])?;
                    }
                }
            }
        }
    }
    Ok(())
}
