// SPDX-License-Identifier: AGPL-3.0-only
//! 離線測試只用合成訊號，直接通過專案的音訊圖、C 核心與匯出器。
use super::*;
use std::{f64::consts::TAU, fs, time::Instant};

struct Fixture(PathBuf);
impl Fixture {
    fn new() -> Self {
        let dir = Path::new(".local").join("recipe-tests").join(media::id());
        fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }
    fn track(&self, s: &mut Song, p: &mut Pool, data: &[Frame], voice: bool) -> usize {
        let (file, a) = codec::store(&self.0, data).unwrap();
        p.insert(file.clone(), a);
        s.add(file, data.len(), voice, 0)
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

// 與介面共用整首套用入口，每輪從乾淨的三條軌道開始。
fn apply(s: &mut Song, vocal: usize, style: usize) {
    for i in [vocal, 0, MAIN] {
        s.tracks[i].fx.clear();
    }
    s.tracks[0].key = None;
    s.whole_recipe(vocal, style).unwrap();
    assert_eq!(s.tracks[0].key, Some(vocal));
}

fn mix(s: &Song, p: &Pool, block: usize) -> Vec<Frame> {
    let mut g = Graph::new(s, p).unwrap();
    let mut pos = g.prime(0);
    let mut out = vec![[0.; 2]; s.len()];
    for chunk in out.chunks_mut(block) {
        g.render(pos, chunk);
        pos += chunk.len();
    }
    assert!(out.as_flattened().iter().all(|v| v.is_finite()));
    out
}

fn synth(dir: &Fixture, n: usize) -> (Song, Pool, usize) {
    let mut s = Song::default();
    let mut p = Pool::new();
    let mut backing = Vec::with_capacity(n);
    let mut vocal = Vec::with_capacity(n);
    for i in 0..n {
        let phase = TAU * i as f64 / RATE as f64;
        let tone = |hz: f64| (phase * hz).sin() as f32;
        let bass = 0.10 * tone(110.);
        backing.push([bass + 0.07 * tone(330.), bass + 0.07 * tone(440.)]);
        let pulse = 0.58 + 0.4 * tone(2.);
        let f = phase * 200. + 0.35 * (phase * 5.).sin();
        let vowel = (f.sin() + 0.46 * (2. * f).sin() + 0.24 * (4. * f).sin()) as f32;
        let hiss = 0.05 * tone(6650.) * tone(1.).max(0.).powi(64);
        vocal.push([pulse * 0.18 * vowel + hiss; 2]);
    }
    dir.track(&mut s, &mut p, &backing, false);
    let lead = dir.track(&mut s, &mut p, &vocal, true);
    (s, p, lead)
}

#[test]
fn frames_bypass_and_state() {
    let dir = Fixture::new();
    let (dry, p, lead) = synth(&dir, 8193);
    let original = mix(&dry, &p, BLOCK);
    for style in 0..recipes::NAMES.len() {
        let mut s = dry.clone();
        apply(&mut s, lead, style);
        let wet = mix(&s, &p, BLOCK);
        assert_ne!(wet, original);
        let single = mix(&s, &p, 1);
        for (i, (a, b)) in wet.iter().zip(&single).enumerate() {
            assert_eq!(a, b, "預設 {style} 第 {i} 個樣本");
        }
        s.tracks[lead].fx.swap(0, 1);
        s.tracks[lead].fx[1].bypass = true;
        media::save(&dir.0, &s).unwrap();
        let (restored, pool) = media::load(&dir.0).unwrap();
        assert_eq!(restored, s);
        assert_eq!(mix(&restored, &pool, 211), mix(&s, &p, BLOCK));
        for slot in s.tracks.iter_mut().flat_map(|t| &mut t.fx) {
            slot.bypass = true;
        }
        assert_eq!(mix(&s, &p, 173), original);
    }
}

#[test]
fn compensated_impulse_and_ducking() {
    let dir = Fixture::new();
    let mut p = Pool::new();
    let mut s = Song::default();
    let mut backing = vec![[0.; 2]; RATE];
    backing[173] = [0.25, -0.25];
    backing[RATE / 2..].fill([0.05; 2]);
    dir.track(&mut s, &mut p, &backing, false);
    let key: Vec<_> = (0..RATE)
        .map(|i| {
            if i < RATE / 4 {
                [0.; 2]
            } else {
                [(TAU * 200. * i as f64 / RATE as f64).sin() as f32 * 0.23; 2]
            }
        })
        .collect();
    let lead = dir.track(&mut s, &mut p, &key, true);
    s.tracks[lead].output = None;
    for (style, name) in recipes::NAMES.iter().enumerate() {
        apply(&mut s, lead, style);
        let latency: usize = [lead, 0, MAIN]
            .iter()
            .flat_map(|&i| &s.tracks[i].fx)
            .map(|slot| {
                let Effect::Core(id, ref v) = slot.effect else {
                    unreachable!()
                };
                fx::Slot::new(id, v).unwrap().latency()
            })
            .sum();
        assert!(latency > 0);
        assert_eq!(Graph::new(&s, &p).unwrap().latency, latency);
        let a = mix(&s, &p, 211);
        let peak = a
            .iter()
            .enumerate()
            .max_by(|(_, x), (_, y)| x[0].abs().total_cmp(&y[0].abs()))
            .unwrap()
            .0;
        assert_eq!(peak, 173);
        s.tracks[0].fx[0].bypass = true;
        let unkeyed = mix(&s, &p, 211);
        assert_eq!(a[173], unkeyed[173]);
        let duck = 20. * (a[RATE - 500][0] / unkeyed[RATE - 500][0]).log10();
        println!("{name} 延遲 {latency} 樣本，伴奏 {duck:.2} dB");
        assert!((-4.0..-0.1).contains(&duck));
    }
}

fn levels(data: &[Frame]) -> (f64, f64) {
    let (l, p) = codec::measure(data).unwrap();
    assert!(l.is_finite() && p.is_finite() && p > 0.);
    (l, 20. * p.log10())
}

#[test]
fn loudness_and_export() {
    let dir = Fixture::new();
    let (mut song, p, lead) = synth(&dir, 3 * RATE);
    let (l, tp) = levels(&mix(&song, &p, BLOCK));
    println!("原始混音 {l:.2} LUFS {tp:.2} dBTP");
    for (style, name) in recipes::NAMES.iter().enumerate() {
        apply(&mut song, lead, style);
        let (l, tp) = levels(&mix(&song, &p, BLOCK));
        assert!(tp <= -1.);
        let path = dir.0.join("mix.wav");
        codec::export(&song, &p, &path, MAIN, true).unwrap();
        let (out, peak) = levels(&codec::decode(&path).unwrap());
        println!("{name} 處理後 {l:.2} LUFS {tp:.2} dBTP，匯出 {out:.2} LUFS {peak:.2} dBTP");
        assert!((out + 14.).abs() < 0.05 && peak <= -0.999);
    }
}

#[test]
fn peak_protection() {
    let dir = Fixture::new();
    let mut p = Pool::new();
    let mut s = Song::default();
    // 樣本之間的短暫過載，保留空白人聲軌。
    let data: Vec<_> = (0..RATE)
        .map(|i| {
            let gain = if (12000..14300).contains(&i) {
                1.65
            } else {
                0.02
            };
            [(TAU * 0.25 * i as f64 + TAU / 8.).sin() as f32 * gain; 2]
        })
        .collect();
    dir.track(&mut s, &mut p, &data, false);
    let (_, dry) = levels(&mix(&s, &p, BLOCK));
    assert!(dry > 2.);
    for (style, name) in recipes::NAMES.iter().enumerate() {
        apply(&mut s, 1, style);
        let (_, tp) = levels(&mix(&s, &p, BLOCK));
        let path = dir.0.join("peak.wav");
        codec::export(&s, &p, &path, MAIN, true).unwrap();
        let (_, peak) = levels(&codec::decode(&path).unwrap());
        println!("{name} 過載 {dry:.2} → {tp:.2} → 匯出 {peak:.2} dBTP");
        assert!(tp <= -1. && peak <= -0.999);
    }
}

// 穩態一秒含 200 個整數週期。扣除輸入各頻率的正弦與餘弦投影。
// 殘差含新增諧波、雜訊及慢速增益變化，不能代替真人歌聲聽感。
fn residual(data: &[Frame], harmonics: &[(usize, f64)]) -> f64 {
    let window = &data[RATE * 2..RATE * 3];
    let power: f64 = window.iter().map(|x| (x[0] as f64).powi(2)).sum();
    let mut kept = 0.;
    for &(h, _) in harmonics {
        let (mut sin, mut cos) = (0., 0.);
        for (i, x) in window.iter().enumerate() {
            let phase = TAU * 200. * (h * i) as f64 / RATE as f64;
            let y = x[0] as f64;
            sin += phase.sin() * y;
            cos += phase.cos() * y;
        }
        kept += 2. * (sin * sin + cos * cos) / RATE as f64;
    }
    100. * ((power - kept).max(0.) / kept).sqrt()
}

#[test]
fn steady_tone_and_vowel() {
    let dir = Fixture::new();
    for (label, harmonics) in [
        ("純音", vec![(1, 1.)]),
        (
            "合成母音",
            vec![
                (1, 0.8),
                (2, 0.35),
                (3, 0.55),
                (4, 0.25),
                (6, 0.3),
                (13, 0.08),
            ],
        ),
    ] {
        let mut p = Pool::new();
        let mut s = Song::default();
        let data: Vec<_> = (0..RATE * 4)
            .map(|i| {
                let v: f64 = harmonics
                    .iter()
                    .map(|&(h, a)| a * (TAU * 200. * (h * i) as f64 / RATE as f64).sin())
                    .sum();
                [v as f32 * 0.15; 2]
            })
            .collect();
        let lead = dir.track(&mut s, &mut p, &data, true);
        let dry = residual(&mix(&s, &p, BLOCK), &harmonics);
        for (style, name) in recipes::NAMES.iter().enumerate() {
            apply(&mut s, lead, style);
            let pct = residual(&mix(&s, &p, BLOCK), &harmonics);
            println!("{name} {label} 殘差 {dry:.4}% → {pct:.4}%");
            assert!(pct < 1.);
        }
    }
}

#[test]
#[ignore = "手動執行十分鐘雙軌串流測速"]
fn ten_minutes() {
    let dir = Fixture::new();
    let (mut s, p, lead) = synth(&dir, RATE * 5);
    for track in [0, lead] {
        let clip = s.tracks[track].clips[0].clone();
        for j in 1..120 {
            s.tracks[track].clips.push(Clip {
                at: j * clip.len,
                ..clip.clone()
            });
        }
    }
    apply(&mut s, lead, 2);
    assert_eq!(s.len(), 600 * RATE);
    let mut g = Graph::new(&s, &p).unwrap();
    let start = Instant::now();
    let pos = g.prime(0);
    let mut buf = [[0.; 2]; BLOCK];
    let mut max = 0f32;
    for i in (0..s.len()).step_by(BLOCK) {
        let part = &mut buf[..BLOCK.min(s.len() - i)];
        g.render(pos + i, part);
        for v in part.as_flattened() {
            assert!(v.is_finite());
            max = max.max(v.abs());
        }
    }
    let sec = start.elapsed().as_secs_f64();
    assert!(max > 0. && max < 1.);
    println!(
        "十分鐘雙軌補救鏈 {sec:.2} 秒，{:.2} 倍即時，峰值 {max:.4}",
        600. / sec
    );
}
