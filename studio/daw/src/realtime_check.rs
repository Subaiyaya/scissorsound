// SPDX-License-Identifier: AGPL-3.0-only
//! 使用裝置時鐘節奏餵 Live，完全不啟動裝置。與裝置回呼不同，這裡量的是混音本身。
use super::*;
use serde_json::{json, Value};
use std::{
    fs,
    io::Write,
    sync::atomic::Ordering::Relaxed,
    thread,
    time::{Duration, Instant},
};
use transport::Live;

pub(crate) fn memory() -> Res<(usize, usize)> {
    use windows_sys::Win32::System::{ProcessStatus::*, Threading::GetCurrentProcess};
    unsafe {
        let mut mem: PROCESS_MEMORY_COUNTERS_EX = std::mem::zeroed();
        let len = std::mem::size_of_val(&mem) as u32;
        if GetProcessMemoryInfo(
            GetCurrentProcess(),
            (&mut mem as *mut PROCESS_MEMORY_COUNTERS_EX).cast(),
            len,
        ) == 0
        {
            return Err(std::io::Error::last_os_error().into());
        }
        Ok((mem.WorkingSetSize, mem.PrivateUsage))
    }
}

fn cpu() -> Res<(u64, u64)> {
    use windows_sys::Win32::Foundation::FILETIME;
    #[link(name = "kernel32")]
    extern "system" {
        fn GetSystemTimes(idle: *mut FILETIME, kernel: *mut FILETIME, user: *mut FILETIME) -> i32;
    }
    let mut i = FILETIME {
        dwLowDateTime: 0,
        dwHighDateTime: 0,
    };
    let (mut k, mut u) = (i, i);
    if unsafe { GetSystemTimes(&mut i, &mut k, &mut u) } == 0 {
        return Err(std::io::Error::last_os_error().into());
    }
    let ticks = |f: FILETIME| (u64::from(f.dwHighDateTime) << 32) | u64::from(f.dwLowDateTime);
    Ok((ticks(i), ticks(k) + ticks(u)))
}

fn cue(start: Instant, frame: usize) {
    let wait = Duration::from_secs_f64(frame as f64 / RATE as f64).saturating_sub(start.elapsed());
    if !wait.is_zero() {
        thread::sleep(wait)
    }
}

fn setup(dir: &Path, seconds: usize) -> Res<(Song, Pool)> {
    let mut s = Song::default();
    let mut pool = Pool::new();
    for (i, hz) in [113., 211., 263., 331.].into_iter().enumerate() {
        let data = (0..RATE * (seconds + 2))
            .map(|n| {
                let x = (n % RATE) as f64 / RATE as f64 * std::f64::consts::TAU;
                let v = (0.055 * (x * hz).sin() * (1. + 0.27 * (x * 3.).cos())) as f32;
                [v, v]
            })
            .collect::<Vec<_>>();
        let (key, a) = codec::store(dir, &data)?;
        pool.insert(key.clone(), a);
        let t = s.add(key, data.len(), i > 0, 0);
        if i > 0 {
            s.whole_recipe(t, 1)?;
        }
    }
    let group = s.tracks.len();
    let ret = group + 1;
    s.tracks.push(Track {
        kind: Kind::Group,
        ..Track::new("人聲群組".into())
    });
    let mut space = fx::params(8).iter().map(|p| p.3).collect::<Vec<_>>();
    space[2] = 100.;
    s.tracks.push(Track {
        kind: Kind::Return,
        fx: vec![Insert::on(Effect::Core(8, space))],
        ..Track::new("全濕回送".into())
    });
    for t in &mut s.tracks[3..6] {
        t.output = Some(group);
        t.sends.push(SendTo {
            to: ret,
            db: -15.,
            pre: false,
        });
    }
    s.tracks[4].curve = vec![(0, -4.), (RATE * 3, -0.5), (RATE * 6, -3.)];
    s.tracks[3].fx[0]
        .automation
        .insert(9, vec![(0, 0.), (RATE * 3, 1.), (RATE * 6, -1.)]);
    Ok((s, pool))
}

fn move_controls(song: &mut Song, step: usize, cursor: usize) {
    // 每次都能重現的偽隨機推桿與旋鈕。換序與插拔保留固定頻率方便交叉比對。
    let mut seed = (step as u32 + 1).wrapping_mul(2654435761);
    seed ^= seed >> 16;
    seed = seed.wrapping_mul(2246822519);
    let v = (seed >> 8) as f32 / 8388608. - 1.;
    song.tracks[3].db = -4. + 3. * v;
    if let Effect::Core(_, values) = &mut song.tracks[3].fx[0].effect {
        values[1] = 85. + 30. * v;
    }
    match step % 150 {
        10 | 30 => {
            let slot = &mut song.tracks[4].fx[4];
            slot.bypass = !slot.bypass;
        }
        45 => song.tracks[3].fx.push(Insert::on(Effect::Delay(1537))),
        65 => {
            song.tracks[3].fx.pop();
        }
        80 | 100 => song.tracks[5].fx.swap(0, 1),
        115 => {
            song.tracks[4].curve = vec![(0, -3.), (cursor, -3.), (cursor + RATE, -6.)];
        }
        135 => {
            song.tracks[4].curve = vec![(0, -6.), (cursor, -6.), (cursor + RATE, -3.)];
        }
        _ => {}
    }
}

fn stress(s: &Song, pool: &Pool, n: usize, seconds: usize) -> Res<Value> {
    let mut song = s.clone();
    let (control, mut live) = Live::new(&song, pool, 0, false)?;
    let mut frames = vec![[0.; 2]; n];
    let total = RATE * seconds;
    let period = n as f64 / RATE as f64;
    let mut times = Vec::with_capacity(total / n + 1);
    let mut prev = [0.; 2];
    let (mut jump, mut peak) = (0f32, 0f32);
    let (mut quiet, mut longest, mut late, mut service, mut errors, mut clicks) =
        (0, 0, 0, 0, 0, 0);
    let (mut step, mut sent, mut applied, mut applied_count) = (0, 0, 0, 0);
    let mut latency = vec![(0, live.latency())];
    let mut usage = Vec::with_capacity(20);
    let mut max_completion_ms = 0f64;
    let mut over_20 = 0;
    let mut over_25 = 0;
    let mut longest_stall = 0;
    let mut stall = 0;
    let (idle, all) = cpu()?;
    let start = Instant::now();
    for at in (0..total).step_by(n) {
        cue(start, at);
        if at >= step * (RATE / 25) && at + RATE / 2 < total {
            move_controls(&mut song, step, at);
            sent = control.update(&song, pool);
            step += 1;
        }
        let begin = Instant::now();
        live.process(at, &mut frames, &[]);
        let elapsed = begin.elapsed().as_secs_f64();
        // 自該區塊應開始的時刻起算，含排程晚到與控制送出。另列預取目標，不抵銷逾時。
        let completion = (start.elapsed().as_secs_f64() - at as f64 / RATE as f64) * 1000.;
        max_completion_ms = max_completion_ms.max(completion);
        if completion > 20. {
            over_20 += 1;
        }
        if completion > 25. {
            over_25 += 1;
        }
        if completion > period * 1000. {
            late += 1;
            stall += 1;
            longest_stall = longest_stall.max(stall);
        } else {
            stall = 0;
        }
        if elapsed > period {
            service += 1;
        }
        times.push(elapsed * 1000.);
        if at >= usage.len() * 5 * RATE {
            let (rss, private) = memory()?;
            usage.push((at, rss, private));
        }
        if live.revision() != applied {
            applied = live.revision();
            applied_count += 1;
        }
        if control.error.load(Relaxed) {
            errors += 1;
        }
        if live.latency() != latency.last().unwrap().1 {
            latency.push((at, live.latency()));
        }
        for &f in &frames {
            if !f[0].is_finite() || !f[1].is_finite() {
                return Err("即時混音有非有限樣本".into());
            }
            let diff = (f[0] - prev[0]).abs().max((f[1] - prev[1]).abs());
            jump = jump.max(diff);
            if diff > 0.08 {
                clicks += 1;
            }
            prev = f;
            let level = f[0].abs().max(f[1].abs());
            peak = peak.max(level);
            if level < 1e-7 {
                quiet += 1;
            } else {
                quiet = 0;
            }
            longest = longest.max(quiet);
        }
    }
    let (idle2, all2) = cpu()?;
    times.sort_by(f64::total_cmp);
    let count = times.len();
    Ok(
        json!({"buffer":n,"seconds":seconds,"count":count,"period_ms":period*1000.,
        "median_ms":times[count/2],"p99_ms":times[(count*99).div_ceil(100)-1],"max_ms":times[count-1],
        "service_misses":service,"clock_misses":late,"peak":peak,"max_delta":jump,
        "delta_over_008":clicks,"silent_run":longest,"latency_changes":latency,
        "sent":sent,"last_revision":applied,"applied_count":applied_count,"error_blocks":errors,
        "max_completion_ms":max_completion_ms,"over_20ms":over_20,"over_25ms":over_25,
        "consecutive_clock_misses":longest_stall,"memory":usage,"system_cpu_pct":100.*(1.-(idle2-idle) as f64/(all2-all).max(1) as f64)}),
    )
}

// 兩軌分居左右，使用不重複的已知數列。插入與移除延遲的交叉過渡也須對齊原時間碼。
fn alignment(dir: &Path, n: usize) -> Res<Value> {
    let mut song = Song::default();
    let mut pool = Pool::new();
    let pattern = |i: usize| ((i * 11939 + i / 113) % 524287) as f32 / 1048576. - 0.25;
    for ch in 0..2 {
        let data = (0..RATE * 3)
            .map(|i| {
                let mut f = [0.; 2];
                f[ch] = pattern(i);
                f
            })
            .collect::<Vec<_>>();
        let (key, a) = codec::store(dir, &data)?;
        pool.insert(key.clone(), a);
        song.add(key, data.len(), ch == 1, 0);
    }
    let (ctl, mut live) = Live::new(&song, &pool, 0, false)?;
    let mut buf = vec![[0.; 2]; n];
    let mut worst = 0f32;
    let mut changed = vec![];
    let mut revision = 0;
    let start = Instant::now();
    for at in (0..2 * RATE).step_by(n) {
        cue(start, at);
        if at >= RATE / 2 && revision == 0 {
            song.tracks[3].fx.push(Insert::on(Effect::Delay(1537)));
            revision = ctl.update(&song, &pool);
        }
        if at >= RATE * 5 / 4 && revision == 1 {
            song.tracks[3].fx.clear();
            revision = ctl.update(&song, &pool);
        }
        live.process(at, &mut buf, &[]);
        if live.revision() as usize > changed.len() {
            changed.push((at, live.latency()));
        }
        for (j, x) in buf.iter().enumerate() {
            if at + j >= 96 {
                worst = worst
                    .max((x[0] - pattern(at + j)).abs())
                    .max((x[1] - pattern(at + j)).abs());
            }
        }
    }
    Ok(json!({"buffer":n,"worst":worst,"changes":changed,"error":ctl.error.load(Relaxed)}))
}

pub fn run(dst: &Path) -> Res<()> {
    let mut file = fs::File::create_new(dst)?;
    let dir = std::env::temp_dir().join(format!("cook-test-{}", media::id()));
    fs::create_dir(&dir)?;
    let seconds = if std::env::var_os("COOK_SHORT_CHECK").is_some() {
        10
    } else {
        75
    };
    let result = (|| -> Res<()> {
        let (song, pool) = setup(&dir, seconds)?;
        let mut delays = vec![];
        for i in 1..=9 {
            let params = fx::params(i).iter().map(|p| p.3).collect::<Vec<_>>();
            delays.push(fx::Slot::new(i, &params)?.latency());
        }
        writeln!(
            file,
            "{}",
            json!({"core_latency":delays,"rate":RATE,"fx_counts":song.tracks.iter().map(|t|t.fx.len()).collect::<Vec<_>>()})
        )?;
        for n in [128, 256, 512, 1024] {
            writeln!(file, "{}", stress(&song, &pool, n, seconds)?)?;
            writeln!(file, "{}", alignment(&dir, n)?)?;
            file.sync_all()?;
        }
        Ok(())
    })();
    fs::remove_dir_all(dir)?;
    result
}
