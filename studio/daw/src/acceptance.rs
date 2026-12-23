// SPDX-License-Identifier: AGPL-3.0-only
use super::*;
use std::fs;

#[test]
fn full_disk_keeps_previous_mix() -> Res<()> {
    let dir = Path::new(".local").join("歌 テスト").join(media::id());
    fs::create_dir_all(&dir)?;
    let dst = dir.join("テスト 01.wav");
    let other = dst.with_extension("writing");
    fs::write(&dst, b"old mix")?;
    fs::write(&other, b"unrelated")?;
    let err = save_output(&dst, |file| {
        file.write_all(b"partial")?;
        Err(std::io::Error::from_raw_os_error(112).into())
    })
    .unwrap_err();
    assert_eq!(
        err.downcast_ref::<std::io::Error>().unwrap().raw_os_error(),
        Some(112)
    );
    assert_eq!(fs::read(&dst)?, b"old mix");
    assert_eq!(fs::read_dir(&dir)?.count(), 2);
    save_output(&dst, |f| Ok(f.write_all(b"new mix")?))?;
    assert_eq!(fs::read(&dst)?, b"new mix");
    assert_eq!(fs::read(&other)?, b"unrelated");
    fs::remove_dir_all(dir)?;
    Ok(())
}

#[test]
fn splice_sample_exact_and_crossfade() -> Res<()> {
    let dir = Path::new(".local").join("つなぎ 01").join(media::id());
    let mut pr = project::Project::new(dir.clone())?;
    let signal: Vec<_> = (0..8400)
        .map(|i| [0.5 * (i as f32 * 0.025).sin(); 2])
        .collect();
    let (file, audio) = store(&dir, &signal)?;
    pr.insert(file, audio, false, 0)?;
    let mut song = pr.song.clone();
    song.tracks[0].clips[0].fade_in = 3400;
    let dry = mix(&song, &pr.pool, MAIN)?;
    for at in [8300, 4097, 3101, 3] {
        song.split(0, 0, at);
    }
    assert_eq!(mix(&song, &pr.pool, MAIN)?, dry);
    let (file, audio) = store(&dir, &vec![[0.5; 2]; 8400])?;
    pr.pool.insert(file.clone(), audio);
    let mut c = pr.song.tracks[0].clips[0].clone();
    c.file = file;
    c.len = 4800;
    for overlap in [1, 43, 1001] {
        for (power, len) in [(false, 0), (false, 240), (true, 240)] {
            let start = c.len - overlap;
            let b = Clip {
                at: start,
                src: 1200,
                equal_power: power,
                crossfade: len,
                ..c.clone()
            };
            song.tracks[0].clips = vec![c.clone(), b];
            let rendered = mix(&song, &pr.pool, MAIN)?;
            for (idx, frame) in rendered[start..c.len].iter().enumerate() {
                let n = if len == 0 { overlap } else { len.min(overlap) };
                let x = if n == 1 {
                    0.5
                } else {
                    ((idx as f32 - ((overlap - n) / 2) as f32) / (n - 1) as f32).clamp(0., 1.)
                };
                let target = if power {
                    0.5 * (x.sqrt() + (1. - x).sqrt())
                } else {
                    0.5
                };
                assert!(
                    (frame[0] - target).abs() < 1e-6,
                    "{overlap} {idx} {frame:?}"
                );
            }
        }
    }
    pr.commit(song)?;
    let before = mix(&pr.song, &pr.pool, MAIN)?;
    drop(pr);
    let pr = project::Project::open(dir.clone())?;
    assert_eq!(mix(&pr.song, &pr.pool, MAIN)?, before);
    drop(pr);
    fs::remove_dir_all(dir)?;
    Ok(())
}

#[test]
fn missing_and_very_short_recording() -> Res<()> {
    let dir = Path::new(".local").join("短い 歌").join(media::id());
    let mut s = Song::default();
    s.offset_ms = 100;
    fs::create_dir_all(&dir)?;
    media::save(&dir, &s)?;
    let key = media::id();
    let marker = dir.join("record.json");
    media::atomic(&marker, &serde_json::to_vec(&(&key, 111))?)?;
    let error = media::load(&dir).err().unwrap().to_string();
    assert!(error.contains(&key) && marker.exists());
    let data = vec![[0.24; 2]; 1200];
    media::write(&mut fs::File::create(dir.join(&key))?, &data)?;
    let (saved, pool) = media::load(&dir)?;
    let clip = &saved.tracks[3].clips[0];
    assert_eq!((clip.at, clip.src, clip.len), (0, 0, 1200));
    assert_eq!(&*pool[&key].samples, data.as_slice());
    assert!(!marker.exists());
    drop(pool);
    let lost = dir.join("missing.pcm");
    fs::rename(dir.join(&key), &lost)?;
    assert!(media::load(&dir).err().unwrap().to_string().contains(&key));
    fs::rename(&lost, dir.join(&key))?;
    assert_eq!(media::load(&dir)?.0, saved);
    fs::remove_dir_all(dir)?;
    Ok(())
}

#[test]
fn three_file_takes_to_aligned_stereo() -> Res<()> {
    let dir = Path::new(".local").join("三回目 ベスト").join(media::id());
    let mut pr = project::Project::new(dir.clone())?;
    let n = RATE * 2;
    let mut backing = vec![[0.; 2]; n];
    for i in (13337..83000).step_by(1877) {
        backing[i][0] = 0.25;
    }
    let (key, a) = store(&dir, &backing)?;
    pr.insert(key, a, false, 0)?;
    for take in 1..=3 {
        let path = dir.join(format!("歌 {take}.wav"));
        let mut w = hound::WavWriter::create(
            &path,
            hound::WavSpec {
                channels: 2,
                sample_rate: 48000,
                bits_per_sample: 16,
                sample_format: hound::SampleFormat::Int,
            },
        )?;
        for f in &backing {
            w.write_sample(0i16)?;
            w.write_sample((f[0] * 16384.) as i16 * take)?;
        }
        w.finalize()?;
        let rec = transport::Active::start(&pr, 0, true, Default::default(), Some(decode(&path)?));
        let result = rec
            .done
            .recv_timeout(std::time::Duration::from_secs(10))??
            .unwrap();
        assert_eq!(pr.take(result)?, take as usize + 2);
    }
    let mut s = pr.song.clone();
    assert!(s.comp(4, 0, 12000, 85000));
    assert!(s.tracks[4].mute);
    assert!(!s.tracks[3].mute && !s.tracks[5].mute);
    s.tracks[3].mute = true;
    s.tracks[5].mute = true;
    pr.commit(s)?;
    drop(pr);
    let pr = project::Project::open(dir.clone())?;
    for name in ["試唱 02.wav", "試唱 02.flac"] {
        let dst = dir.join(name);
        export(&pr.song, &pr.pool, &dst, MAIN, false)?;
        let data = decode(&dst)?;
        assert_eq!(data.len(), n);
        for (idx, (actual, src)) in data.iter().zip(&backing).enumerate() {
            assert_eq!(*actual, [src[0]; 2], "幀 {idx}");
        }
    }
    drop(pr);
    fs::remove_dir_all(dir)?;
    Ok(())
}
