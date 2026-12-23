use super::*;
#[path = "live.rs"]
mod live;
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
pub use live::{Control, Live};
use rtrb::RingBuffer;
use std::{
    fs::File,
    io::{BufWriter, Write},
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering::*},
        mpsc, Arc,
    },
    thread,
    time::{Duration, Instant},
};

#[derive(Clone, Default, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(default)]
pub struct Options {
    pub input: String,
    pub output: String,
    #[serde(skip)]
    pub click: bool,
    /// 預設略過高延遲效果，只影響監聽分支。
    pub full_monitor: bool,
    #[serde(skip)]
    pub cycle: Option<(usize, usize)>,
    pub channel: usize,
    pub pair: usize,
    pub sample_rate: u32,
    pub buffer: u32,
    pub asio: String,
}
#[path = "devices.rs"]
mod io;
pub use io::{channel_name, drivers, host, init_air, inventory, Meter, Preview};
/// 量測已補償過的錄音殘差。正值代表下一次錄音要提前。
pub fn calibrate(current_ms: i32, reference: usize, captured: usize) -> Res<i32> {
    let delta = captured as i128 - reference as i128;
    let ms =
        current_ms as i128 + (delta * 1000 + delta.signum() * (RATE / 2) as i128) / RATE as i128;
    if delta.abs() > (2 * RATE) as i128 || !(-2000..=2000).contains(&ms) {
        return Err("拍點間距及累計校正都須在兩秒內".into());
    }
    Ok(ms as i32)
}

fn endpoints(host: &cpal::Host, input: bool) -> Res<Vec<(String, cpal::Device)>> {
    let list = if input {
        host.input_devices()?
    } else {
        host.output_devices()?
    };
    let mut result: Vec<_> = list.filter_map(|d| d.name().ok().map(|n| (n, d))).collect();
    // 同名裝置全標序號，避免拔除後默默改用剩下的另一支麥克風。
    let mut counts = std::collections::HashMap::new();
    for (name, _) in &result {
        counts.entry(name.clone()).or_insert((0, 0)).0 += 1;
    }
    for (name, _) in &mut result {
        if let Some((total, index)) = counts.get_mut(name) {
            if *total > 1 {
                *index += 1;
                *name = format!("{name} 〔{index}〕");
            }
        }
    }
    Ok(result)
}
pub fn devices(input: bool) -> Res<Vec<String>> {
    let host = cpal::host_from_id(cpal::HostId::Wasapi)?;
    Ok(endpoints(&host, input)?
        .into_iter()
        .map(|(name, _)| name)
        .collect())
}
fn device(
    input: bool,
    name: &str,
    opts: &Options,
) -> Res<(cpal::Device, cpal::StreamConfig, cpal::SampleFormat)> {
    let host = cpal::host_from_id(cpal::HostId::Wasapi)?;
    let d = if name.is_empty() {
        if input {
            host.default_input_device()
        } else {
            host.default_output_device()
        }
    } else {
        endpoints(&host, input)?
            .into_iter()
            .find(|(n, _)| n == name)
            .map(|(_, d)| d)
    }
    .ok_or("找不到指定的 WASAPI 裝置，請重新選擇")?;
    let cfg = if input {
        d.default_input_config()?
    } else {
        d.default_output_config()?
    };
    use cpal::SampleFormat::*;
    if !matches!(cfg.sample_format(), F32 | I16 | I32)
        || cfg.channels() == 0
        || !matches!(cfg.sample_rate().0, 44100 | 48000 | 88200 | 96000)
    {
        return Err(
            "需 Windows 共用模式浮點或 16／32 位元 PCM，支援 44.1、48、88.2、96 kHz".into(),
        );
    }
    let mut config = cfg.config();
    if opts.sample_rate != 0 && config.sample_rate.0 != opts.sample_rate {
        return Err(format!(
            "{}目前為 {} Hz，請選「自動」或先調整 Windows 音效格式。",
            if input { "輸入" } else { "輸出" },
            config.sample_rate.0
        )
        .into());
    }
    config.buffer_size = cpal::BufferSize::Fixed(opts.frames());
    Ok((d, config, cfg.sample_format()))
}
fn capture<T: cpal::Sample>(
    data: &[T],
    channels: usize,
    ch: usize,
    mic: &mut rtrb::Producer<Frame>,
) -> bool
where
    f32: cpal::FromSample<T>,
{
    for x in data.chunks_exact(channels) {
        if mic.push(io::select(x, ch)).is_err() {
            return false;
        }
    }
    true
}
trait OutputSamples {fn next_frame(&mut self)->Option<Frame>;}
impl OutputSamples for rtrb::Consumer<Frame>{fn next_frame(&mut self)->Option<Frame>{self.pop().ok()}}
impl OutputSamples for io::Output{fn next_frame(&mut self)->Option<Frame>{self.read()}}
fn playback<T: cpal::Sample + cpal::FromSample<f32>>(
    data: &mut [T],
    channels: usize,
    recv: &mut impl OutputSamples,
) -> usize {
    playback_pair(data, channels, recv, 0)
}
fn playback_pair<T: cpal::Sample + cpal::FromSample<f32>>(
    data: &mut [T],
    channels: usize,
    recv: &mut impl OutputSamples,
    pair: usize,
) -> usize {
    let mut lost = 0;
    for x in data.chunks_exact_mut(channels) {
        let [l, r] = recv.next_frame().unwrap_or_else(|| {
            lost += 1;
            [0.; 2]
        });
        x.fill(T::EQUILIBRIUM);
        let sample = |v: f32| T::from_sample(if v.is_finite() { v.clamp(-1., 1.) } else { 0. });
        x[pair] = sample(if channels == 1 { (l + r) * 0.5 } else { l });
        if channels > 1 {
            x[pair + 1] = sample(r);
        }
    }
    lost
}

// 有些驅動程式在熱拔除後停止回呼，也沒發送錯誤通知。
#[derive(Default)]
struct Watch {
    beat: Arc<AtomicUsize>,
    last: Option<(usize, Instant)>,
}
impl Watch {
    fn stalled(&mut self, now: Instant) -> bool {
        let n = self.beat.load(Relaxed);
        match self.last {
            Some((prev, at)) if prev == n => now.duration_since(at) >= Duration::from_secs(3),
            _ => {
                self.last = Some((n, now));
                false
            }
        }
    }
}
pub struct Take {
    pub key: String,
    pub at: usize,
    pub a: Arc<Audio>,
    pub arm: Option<usize>,
}
struct Writer {
    key: String,
    at: usize,
    arm: Option<usize>,
    dir: PathBuf,
    file: BufWriter<File>,
    count: usize,
    peak: f32,
}
impl Writer {
    fn start(dir: &Path, at: usize, arm: Option<usize>) -> Res<Self> {
        let key = media::id();
        let file = File::create_new(dir.join(&key))?;
        // 先獨佔建立並同步復原資訊，避免覆蓋待復原的錄音。
        let mut marker = match File::create_new(dir.join("record.json")) {
            Ok(f) => f,
            Err(e) => {
                drop(file);
                let _ = std::fs::remove_file(dir.join(&key));
                if e.kind() == std::io::ErrorKind::AlreadyExists {
                    return Err("有錄音尚未復原，請重新開啟專案".into());
                }
                return Err(e.into());
            }
        };
        marker.write_all(&serde_json::to_vec(&(&key, at))?)?;
        marker.sync_all()?;
        Ok(Self {
            key,
            at,
            arm,
            dir: dir.to_owned(),
            file: BufWriter::with_capacity(65536, file),
            count: 0,
            peak: 0.,
        })
    }
    fn push(&mut self, a: &[Frame]) -> Res<()> {
        self.peak = a
            .iter()
            .flatten()
            .map(|v| v.abs())
            .fold(self.peak, f32::max);
        media::write(&mut self.file, a)?;
        self.count += a.len();
        if self.count >= RATE / 4 {
            self.file.flush()?;
            self.file.get_ref().sync_data()?;
            self.count %= RATE / 4
        }
        Ok(())
    }
    fn close(mut self) -> Res<Take> {
        self.file.flush()?;
        self.file.get_ref().sync_all()?;
        let empty = self.file.get_ref().metadata()?.len() == 0;
        drop(self.file);
        if empty || self.peak == 0. {
            std::fs::remove_file(self.dir.join("record.json"))?;
            std::fs::remove_file(self.dir.join(&self.key))?;
            return Err(
                "無訊號，未保留空白錄音。請到「音訊裝置」選麥克風、輸入 1，檢查增益或裝置占用。"
                    .into(),
            );
        }
        let a = Arc::new(Audio::new(media::Mapping::open(&self.dir.join(&self.key))?));
        Ok(Take {
            key: self.key,
            at: self.at,
            a,
            arm: self.arm,
        })
    }
}
pub fn publish_peak(p:&AtomicUsize,v:f32){p.fetch_max(v.to_bits() as usize,Relaxed);}
pub struct Active {
    control: Control,
    pub live_error: Arc<AtomicBool>,
    pub stop: Arc<AtomicBool>,
    pub pos: Arc<AtomicUsize>,
    pub interrupted: Arc<AtomicBool>,
    pub dropouts: Arc<AtomicUsize>,
    pub meters: Arc<Vec<AtomicUsize>>,
    pub main_peaks: Arc<[AtomicUsize; 2]>,
    pub done: mpsc::Receiver<Res<Option<Take>>>,
    pub recording: bool,
    pub meter: Arc<Meter>,
}
struct Run {
    meter: Arc<Meter>,
    control: Control,
    stop: Arc<AtomicBool>,
    pos: Arc<AtomicUsize>,
    interrupted: Arc<AtomicBool>,
    errors: Arc<AtomicUsize>,
    meters: Arc<Vec<AtomicUsize>>,
    main_peaks: Arc<[AtomicUsize; 2]>,
}
fn fade_in(data:&mut [Frame],remaining:&mut usize){
    for frame in data.iter_mut().take(*remaining){
        let gain=1.-*remaining as f32/(RATE/200) as f32;
        for v in frame {*v*=gain}
        *remaining-=1;
    }
}
impl Active {
    pub fn seek(&self,at:usize){if !self.recording{self.control.seek(at);self.pos.store(at,Release);}}
    pub fn cycle(&self,v:Option<(usize,usize)>){if !self.recording{self.control.set_cycle(v)}}
    pub fn click(&self,v:bool){self.control.click(v)}
    pub fn deferred(&self)->bool{self.control.deferred()}
    pub fn preview(&self, song: &Song, pool: &Pool) {
        self.control.update(song, pool);
    }
    pub fn update(&self, pr: &project::Project) {
        self.preview(&pr.song, &pr.pool);
    }
    pub fn start(
        pr: &project::Project,
        at: usize,
        recording: bool,
        opts: Options,
        simulate: Option<Vec<Frame>>,
    ) -> Self {
        let (tx, done) = mpsc::channel();
        let song = pr.song.clone();
        let dir = pr.dir.clone();
        let pool = pr.pool.clone();
        let control = Control::new();
        control.set_cycle(opts.cycle.filter(|_|!recording));
        control.click(opts.click);
        let handle = Self {
            live_error: control.error.clone(),
            control: control.clone(),
            stop: Arc::new(false.into()),
            pos: Arc::new(at.into()),
            interrupted: Arc::new(false.into()),
            dropouts: Arc::new(0.into()),
            main_peaks: Arc::new([0.into(), 0.into()]),
            meters: Arc::new((0..song.tracks.len()).map(|_| 0.into()).collect()),
            done,
            recording,
            meter: Default::default(),
        };
        let state = Run {
            meter: handle.meter.clone(),
            control,
            stop: handle.stop.clone(),
            pos: handle.pos.clone(),
            interrupted: handle.interrupted.clone(),
            errors: handle.dropouts.clone(),
            meters: handle.meters.clone(),
            main_peaks: handle.main_peaks.clone(),
        };
        thread::spawn(move || {
            let _ = tx.send(state.run(&dir, song, pool, at, recording, opts, simulate));
        });
        handle
    }
}
impl Drop for Active {
    fn drop(&mut self) {
        self.stop.store(true, Release)
    }
}
impl Run {
    fn run(
        &self,
        dir: &Path,
        song: Song,
        pool: Pool,
        at: usize,
        record: bool,
        opts: Options,
        simulate: Option<Vec<Frame>>,
    ) -> Res<Option<Take>> {
        let mut cycle = opts.cycle.filter(|&(a, b)| !record && b > a);
        let mut cursor = cycle.map_or(at, |v| v.0);
        let mut g = Live::start(
            &self.control,
            &song,
            &pool,
            cursor,
            opts.full_monitor,
            vst::Transport {
                recording: record,
                cycle,
            },
        )?;
        let arm = song
            .tracks
            .iter()
            .position(|t| t.arm && t.kind == Kind::Audio);
        let mut click = click::Click::new(
            RATE as f64,
            vec![],
            RATE as f64 * 60. / song.bpm as f64,
            4,
            0.16,
        );
        let mut audio = [[0.; 2]; BLOCK];
        if let Some(data) = simulate {
            let mut w = Writer::start(dir, at, arm)?;
            let mut time = at;
            for b in data.chunks(BLOCK) {
                w.push(b)?;
                g.process(time, &mut audio[..b.len()], b);
                time += b.len()
            }
            g.stop()?;
            return Ok(Some(w.close()?));
        }
        let (mut send, recv) = RingBuffer::<(usize,Frame)>::new(16384);
        let epoch=Arc::new(AtomicUsize::new(0));
        let mut generation=0;
        let mut fade=0;
        let (mic, mut captured) = RingBuffer::<Frame>::new(RATE * 3);
        let drained = Arc::new(AtomicBool::new(false));
        let failed = self.interrupted.clone();
        let mut input_watch = Watch::default();
        let mut output_watch = Watch::default();
        let need_input = record || arm.is_some() || song.tracks.iter().any(|t| t.monitor);
        let input = need_input.then(|| io::Input {
            mic: Some(mic),
            meter: self.meter.clone(),
            beat: input_watch.beat.clone(),
            failed: failed.clone(),
            channel: opts.channel,
        });
        let output = io::Output {
            epoch:epoch.clone(),seen:0,last:[0.;2],tail:0,fade_len:RATE/200,
            recv,
            beat: output_watch.beat.clone(),
            failed: failed.clone(),
            ending: drained.clone(),
            errors: self.errors.clone(),
            pair: opts.pair,
        };
        let mut streams = io::Streams::open(&opts, input, Some(output))?;
        let output_rate = streams.output_rate;
        let mut to_device = rate::Rate::new(RATE, output_rate)?;
        let mut to_engine = rate::Rate::new(streams.input_rate, RATE)?;
        let (mut device_data, mut input_data) =
            (Vec::with_capacity(4096), Vec::with_capacity(4096));
        let desired = (output_rate
            / if song.tracks.iter().any(|t| t.monitor) {
                50
            } else {
                40
            })
        .max(2 * streams.buffer(&opts));
        let mut writer = if record {
            Some(Writer::start(dir, at, arm)?)
        } else {
            None
        };

        let mut started = false;
        let mut mon = [[0.; 2]; BLOCK];
        let mut mon_ring = std::collections::VecDeque::with_capacity(4096);
        let mut end = if record {
            RATE * 86400
        } else {
            cycle.map_or(g.end(), |p| p.1)
        };
        let mut position_floor=cursor;
        let mut finished = false;
        let mut seek = None;
        let mut priming = false;
        let mut publishing = false;
        let mut fresh = usize::MAX;
        while !self.stop.load(Acquire) && !failed.load(Acquire) {
            // 完成本次切換再取最新要求。期間仍泵送裝置並排空輸入。
            if !record && !priming && !publishing && seek.is_none() {
                let next = self.control.cycle();
                if next != cycle {
                    cycle = next;
                    end = cycle.map_or(g.end(), |p| p.1);
                }
                seek = self.control.take_seek().map(|at| at.min(end));
            }
            let asio_queued = streams.pump();
            if started {
                let now = Instant::now();
                if output_watch.stalled(now) || (need_input && input_watch.stalled(now)) {
                    failed.store(true, Release);
                    break;
                }
            }
            let mut frames = [[0.; 2]; BLOCK];
            let mut n = 0;
            while n < BLOCK {
                if let Ok(v) = captured.pop() {
                    frames[n] = v;
                    n += 1
                } else {
                    break;
                }
            }
            if n > 0 {
                to_engine.convert(&frames[..n], false, &mut input_data)?;
                if let Some(w) = &mut writer {
                    w.push(&input_data)?
                }
                for x in &input_data {
                    if mon_ring.len() >= 4096 {
                        mon_ring.pop_front();
                    }
                    mon_ring.push_back(*x)
                }
            }
            // 先前世代的資料可能尚未被消費端跳過，不可拿來充當新聲水位。
            let queued = (16384 - send.slots() + asio_queued).min(fresh);
            let cap = (output_rate * 120 / 1000).min(16384 - 4096);
            let reserve = g.reserve(output_rate);
            let mut target = desired;
            if cycle.is_some() && end.saturating_sub(cursor) <= RATE / 2 {
                target = target.max((desired + reserve).min(cap));
            }
            if let Some(at) = seek {
                let need = (reserve + output_rate / 200).min(cap);
                target = target.max(need);
                if (queued >= need || finished || cursor >= end || !started) && send.slots() >= 4096 {
                    seek = None;
                    cursor = at;
                    g.rewind_begin(at);
                    priming = true;
                    to_device.reset();
                    generation += 1;
                    publishing = true;
                    finished = false;
                    drained.store(false,Release);
                    fade = RATE/200;
                }
            }
            if priming {
                priming = !g.prime_step();
                continue;
            }
            if seek.is_none() && !publishing {
                self.pos.store(cursor.saturating_sub(queued * RATE / output_rate).max(position_floor), Relaxed);
            }
            if finished && queued == 0 && seek.is_none() { break; }
            if !finished && send.slots() >= 4096 && (queued < target || publishing || fade>0) {
                let n = end.saturating_sub(cursor).min(BLOCK);
                if n > 0 {
                    for f in &mut mon[..n] {
                        *f = mon_ring.pop_front().unwrap_or_default()
                    }
                    g.process(cursor, &mut audio[..n], &mon[..n]);
                    if !record && cycle.is_none() {
                        end = g.end();
                    }
                    for (m, &p) in self.meters.iter().zip(g.peaks()) {
                        publish_peak(m,p)
                    }
                    for (k, m) in self.main_peaks.iter().enumerate() {
                        let peak = audio[..n].iter().map(|f| f[k].abs()).fold(0f32, f32::max);
                        publish_peak(m,peak)
                    }
                    if self.control.clicking() {
                        let mut v = [0.; BLOCK];
                        click.render(&mut v[..n], cursor as u64);
                        for j in 0..n {
                            audio[j][0] += v[j];
                            audio[j][1] += v[j]
                        }
                    }
                    fade_in(&mut audio[..n],&mut fade);
                    to_device.convert(
                        &audio[..n],
                        cursor + n >= end && cycle.is_none(),
                        &mut device_data,
                    )?;
                    if g.failed() {
                        failed.store(true, Release)
                    }
                    for x in &device_data {
                        if send.push((generation,*x)).is_err() {
                            self.errors.fetch_add(1, Relaxed);
                        }
                    }
                    fresh = fresh.saturating_add(device_data.len());
                    cursor += n;
                }
                if publishing && ((n > 0 && !device_data.is_empty()) || (cursor >= end && cycle.is_none())) {
                    // 此處和上方推入新聲之間不得 pump，消費端以 Acquire 對應。
                    fresh = if n == 0 { 0 } else { device_data.len() };
                    position_floor = cursor - n;
                    epoch.store(generation,Release);
                    streams.discard_pending();
                    publishing = false;
                }
                if cursor >= end {
                    if let Some((a, _)) = cycle {
                        cursor = a;position_floor=a;
                        g.rewind_begin(a);
                        priming = true;
                    } else {
                        drained.store(true, Release);
                        finished = true
                    }
                }
            }
            if !started && (16384 - send.slots() + asio_queued >= desired || finished) {
                if let Err(e) = streams.play() {
                    if let Some(w) = writer.take() {
                        let _ = w.close();
                    }
                    return Err(e);
                }
                started = true;
            }
            if !priming && !publishing && (queued >= target || finished || send.slots() < 4096) {
                thread::sleep(Duration::from_millis(1))
            }
        }
        drop(streams);
        if g.stop().is_err() {
            failed.store(true, Release);
        }
        if let Some(mut w) = writer {
            let mut tail = Vec::with_capacity(captured.slots());
            while let Ok(v) = captured.pop() {
                tail.push(v)
            }
            to_engine.convert(&tail, true, &mut input_data)?;
            w.push(&input_data)?;
            return Ok(Some(w.close()?));
        }
        if failed.load(Acquire) {
            return Err("音訊裝置或效果處理中斷".into());
        }
        Ok(None)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn pcm_channels_monitor_and_silence() {
        let (mut mic, mut input) = RingBuffer::new(2);
        assert!(!capture(&[0i16, 16384, 0, -8192, 0, 1234], 2, 1, &mut mic));
        let frames = [input.pop().unwrap(), input.pop().unwrap()];
        assert_eq!(frames, [[0.5; 2], [-0.25; 2]]);
        for on in [false, true] {
            let mut song = Song::default();
            song.tracks[1].monitor = on;
            let pool = Pool::new();
            let mut g = Graph::new(&song, &pool).unwrap();
            let mut out = [[0.; 2]; 2];
            g.process(0, &mut out, &frames);
            assert_eq!(out, if on { frames } else { [[0.; 2]; 2] });
        }
        let (mut tx, mut rx) = RingBuffer::new(2);
        tx.push([2., -2.]).unwrap();
        let mut surround = [1f32; 8];
        assert_eq!(playback(&mut surround, 4, &mut rx), 1);
        assert_eq!(surround, [1., -1., 0., 0., 0., 0., 0., 0.]);
        tx.push([0., 0.5]).unwrap();
        let mut mono = [0i16];
        assert_eq!(playback(&mut mono, 1, &mut rx), 0);
        assert_eq!(mono, [8192]);
    }
    #[test]
    fn lost_device_and_uncommitted_take() -> Res<()> {
        let mut w = Watch::default();
        let now = Instant::now();
        assert!(!w.stalled(now));
        w.beat.fetch_add(1, Relaxed);
        assert!(!w.stalled(now + Duration::from_secs(3)));
        assert!(w.stalled(now + Duration::from_secs(6)));
        let dir = std::env::temp_dir().join(format!("cook-{}", media::id()));
        let mut project = project::Project::new(dir.clone())?;
        project.song.offset_ms = calibrate(10, 960, 1440)?;
        media::save(&dir, &project.song)?;
        let mut writer = Writer::start(&dir, 480, None)?;
        writer.push(&vec![[0.25; 2]; RATE / 4])?;
        let key = writer.key.clone();
        assert_eq!(
            std::fs::metadata(dir.join(&key))?.len(),
            (RATE / 4 * 8) as u64
        );
        drop(writer);
        assert!(Writer::start(&dir, 0, None).is_err());
        let (restored, pool) = media::load(&dir)?;
        let clip = &restored.tracks[3].clips[0];
        assert_eq!(clip.file, key);
        assert_eq!((clip.at, clip.src, clip.len), (0, 480, RATE / 4 - 480));
        assert_eq!(pool[&key].samples[0], [0.25; 2]);
        drop(pool);
        assert!(Writer::start(&dir, 0, None)?.close().is_err());
        assert!(!dir.join("record.json").exists());
        std::fs::remove_dir_all(dir)?;
        Ok(())
    }
    #[test]
    fn residual_latency() {
        assert_eq!(calibrate(25, 480, 0).unwrap(), 15);
        assert_eq!(calibrate(-10, 0, 24).unwrap(), -9);
        assert!(calibrate(1999, 0, 96).is_err());
        assert!(calibrate(0, 2 * RATE + 1, 0).is_err());
    }
}

// 讓畫面命令經過實際控制佇列和混音處理，只替換音訊裝置與時鐘。
#[test]
fn live_controls_from_ui() -> Res<()> {
    use ui::{Act, App, LEFT, ROW, TOP};
    let dir = Path::new(".local").join("live-ui").join(media::id());
    let mut project = project::Project::new(dir.clone())?;
    project.song.tracks[1].monitor = true;
    project.song.tracks[1]
        .fx
        .push(Insert::on(Effect::Gain(-6.)));
    let (control, mut engine) = Live::new(&project.song, &project.pool, 0, true)?;
    let mut app = App::new(std::ptr::null_mut(), dir, project);
    let (_tx, done) = mpsc::channel();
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
    let mut canvas = unsafe { surface::Surface::new(1280, 770, 1.)? };
    app.draw(&mut canvas);
    let mut cursor = 0;
    let mut check = |engine: &mut Live, expected: f32| {
        let start = Instant::now();
        let mut buf = [[0.; 2]; BLOCK];
        loop {
            engine.process(cursor, &mut buf, &[[0.5; 2]; BLOCK]);
            cursor += BLOCK;
            if (buf[BLOCK - 1][0] - expected).abs() < 1e-5 {
                break;
            }
            assert!(
                start.elapsed() < Duration::from_secs(4),
                "混音更新未到達，實際 {} 預期 {expected}",
                buf[BLOCK - 1][0]
            );
            std::thread::sleep(Duration::from_millis(2));
        }
    };
    check(&mut engine, 0.5 * gain(-6.));
    let y = TOP + ROW + 84;
    assert!(147 < LEFT);
    app.down(147, y, false)?;
    app.motion(102, y);
    check(&mut engine, 0.5 * gain(-18.));
    app.cancel_edit();
    check(&mut engine, 0.5 * gain(-6.));
    app.act(Act::Bypass(0))?;
    check(&mut engine, 0.5);
    app.act(Act::Mute(1))?;
    check(&mut engine, 0.);
    app.act(Act::Undo)?;
    check(&mut engine, 0.5);
    assert!(app.act(Act::Arm(1)).is_err());
    assert!(app.act(Act::Settings).is_err());
    app.active.as_mut().unwrap().recording = true;
    let before = app.pr.song.clone();
    app.act(Act::Name(1))?;
    assert!(app.act(Act::DeleteTrack).is_err());
    assert!(app.act(Act::Remove).is_err());
    assert_eq!(app.pr.song, before);
    Ok(())
}

#[cfg(test)]
#[path="order_tests.rs"]
mod order_tests;

#[cfg(test)]
#[path="wave_tests.rs"]
mod wave_tests;
#[cfg(test)]
#[path="review_tests.rs"]
mod review_tests;

#[cfg(test)]
pub(crate) fn attach_perf(app:&mut ui::App,control:Control) {
    let (_tx,done)=mpsc::channel();
    app.active=Some(Active{
        live_error:control.error.clone(),control,done,recording:false,
        stop:Default::default(),pos:Default::default(),interrupted:Default::default(),
        dropouts:Default::default(),meters:Default::default(),main_peaks:Default::default(),meter:Default::default()
    });
}
#[test]
fn failed_mix_commit()->Res<()> {
    let pr=crate::perf::setup(1,1)?;
    let (ctl,mut g)=Live::new(&pr.song,&pr.pool,0,false)?;
    let mut app=ui::App::new(std::ptr::null_mut(),pr.dir.clone(),pr);
    attach_perf(&mut app,ctl);
    let before=app.pr.song.clone();
    let rev=app.pr.revision();
    let mut next=before.clone();next.tracks[0].mute=true;
    let bak=app.pr.dir.join("previous.cook.bak");
    std::fs::remove_file(&bak)?;std::fs::create_dir(&bak)?;
    assert!(app.commit_mix(next).is_err());
    assert_eq!(app.pr.song,before);
    assert_eq!(app.pr.revision(),rev);
    let mut buf=[[0.;2];512];
    for i in 0..100 {
        g.process(i*512,&mut buf,&[]);
        if g.revision()==2 {break}
        thread::sleep(Duration::from_millis(2));
    }
    assert_eq!(g.revision(),2);
    assert!(buf[256..].iter().any(|x|x[0].abs()>0.01));
    app.pr.undo(false)?;assert_eq!(app.pr.song,before);
    Ok(())
}
