use super::*;
#[path = "asio.rs"]
mod asio;
pub use asio::{drivers, host, init_air};
pub fn channel_name(ch: usize) -> &'static str {
    match ch {
        1 => "輸入 2",
        2 => "1+2 立體聲",
        _ => "輸入 1",
    }
}
pub fn inventory(path: &Path, init: bool) -> Res<()> {
    let host = cpal::host_from_id(cpal::HostId::Wasapi)?;
    let mut text = String::from("# 本機音訊裝置\n\n## ASIO（64 位元登錄）\n");
    for d in drivers() {
        text.push_str(&format!("- {d}\n"))
    }
    for input in [true, false] {
        let default = if input {
            host.default_input_device()
        } else {
            host.default_output_device()
        }
        .and_then(|d| d.name().ok());
        text.push_str(&format!(
            "\n## WASAPI {}（Windows 預設為 {}）\n",
            if input { "輸入" } else { "輸出" },
            default.unwrap_or_default()
        ));
        for (name, d) in endpoints(&host, input)? {
            let cfg = if input {
                d.default_input_config()
            } else {
                d.default_output_config()
            };
            text.push_str(&format!(
                "- {name}　{}\n",
                cfg.map_or_else(
                    |e| e.to_string(),
                    |c| format!("{} Hz，{} 聲道", c.sample_rate().0, c.channels())
                )
            ));
            if init && name.contains("M-Audio AIR 192 6") {
                let now = Instant::now();
                let (_, c, fmt) = device(input, &name, &Options::default())?;
                let stream = if input {
                    d.build_input_stream_raw(&c, fmt, |_, _| {}, |_| {}, None)
                } else {
                    d.build_output_stream_raw(&c, fmt, |_, _| {}, |_| {}, None)
                };
                let result = stream.map(drop);
                text.push_str(&format!(
                    "  - 只初始化，未啟動串流。{:?}，{:?}\n",
                    result,
                    now.elapsed()
                ));
            }
        }
    }
    std::fs::write(path, text)?;
    Ok(())
}
impl Options {
    pub fn frames(&self) -> u32 {
        match self.buffer {
            64 | 128 | 256 | 512 | 1024 | 2048 | 4096 => self.buffer,
            _ => 512,
        }
    }
    pub fn load(root: &Path) -> Self {
        let o = std::fs::read(root.join("audio.json"))
            .ok()
            .and_then(|v| serde_json::from_slice::<Self>(&v).ok());
        let mut opt = o.unwrap_or_else(|| {
            let air = |input| {
                devices(input)
                    .unwrap_or_default()
                    .into_iter()
                    .find(|s| s.contains("M-Audio AIR 192 6") && (!input || s.contains("1/2")))
                    .unwrap_or_default()
            };
            Self {
                input: air(true),
                output: air(false),
                ..Default::default()
            }
        });
        if !opt.asio.is_empty() && drivers().is_empty() {
            opt.asio.clear()
        }
        if opt.channel > 2 {
            opt.channel = 0
        }
        if opt.pair > 62 {
            opt.pair = 0
        }
        opt
    }
    pub fn save(&self, root: &Path) -> Res<()> {
        media::atomic(&root.join("audio.json"), &serde_json::to_vec_pretty(self)?)
    }
    pub fn routed(&self, s: &Song) -> Self {
        let mut o = self.clone();
        if let Some(t) = s.tracks.iter().find(|t| t.arm && t.kind == Kind::Audio) {
            o.channel = t.input_channel.unwrap_or(o.channel)
        }
        o
    }
}
pub(super) fn select<T: cpal::Sample>(x: &[T], ch: usize) -> Frame
where
    f32: cpal::FromSample<T>,
{
    let sample = |j: usize| {
        let v = x[j].to_sample::<f32>();
        if v.is_finite() {
            v
        } else {
            0.
        }
    };
    if ch == 2 {
        [sample(0), sample(1)]
    } else {
        [sample(ch); 2]
    }
}
#[derive(Default)]
pub struct Meter {
    peak: AtomicUsize,
    maximum: AtomicUsize,
    frames: AtomicUsize,
    rate: AtomicUsize,
}
impl Meter {
    pub fn read(&self) -> f32 {
        f32::from_bits(self.peak.swap(0, Relaxed) as u32)
    }
    pub fn quiet(&self) -> bool {
        self.maximum.load(Relaxed) < 0.0001f32.to_bits() as usize
    }
    pub fn warn(&self) -> bool {
        self.quiet() && self.frames.load(Relaxed) >= self.rate.load(Relaxed).max(1) * 2
    }
    fn update(&self, v: f32, n: usize) {
        let p = v.to_bits() as usize;
        self.peak.fetch_max(p, Relaxed);
        self.maximum.fetch_max(p, Relaxed);
        self.frames.fetch_add(n, Relaxed);
    }
}
pub(super) struct Input {
    pub mic: Option<rtrb::Producer<Frame>>,
    pub channel: usize,
    pub meter: Arc<Meter>,
    pub beat: Arc<AtomicUsize>,
    pub failed: Arc<AtomicBool>,
}
impl Input {
    fn data<T: cpal::Sample>(&mut self, data: &[T], count: usize)
    where
        f32: cpal::FromSample<T>,
    {
        self.beat.fetch_add(1, Relaxed);
        if self.failed.load(Relaxed) {
            return;
        }
        let peak = data
            .chunks_exact(count)
            .map(|x| {
                let [l, r] = select(x, self.channel);
                l.abs().max(r.abs())
            })
            .fold(0., f32::max);
        self.meter.update(peak, data.len() / count);
        if let Some(mic) = &mut self.mic {
            if !capture(data, count, self.channel, mic) {
                self.failed.store(true, Release)
            }
        }
    }
}
pub(super) struct Output {
    pub recv: rtrb::Consumer<(usize,Frame)>,
    pub epoch:Arc<AtomicUsize>,pub seen:usize,pub last:Frame,pub tail:usize,pub fade_len:usize,
    pub pair: usize,
    pub beat: Arc<AtomicUsize>,
    pub failed: Arc<AtomicBool>,
    pub ending: Arc<AtomicBool>,
    pub errors: Arc<AtomicUsize>,
}
impl Output {
    pub fn read(&mut self)->Option<Frame>{
        let epoch=self.epoch.load(Acquire);
        if self.seen!=epoch{self.seen=epoch;self.tail=self.fade_len;}
        if self.tail>0 {
            let gain=self.tail as f32/self.fade_len as f32;
            self.tail-=1;
            return Some(self.last.map(|v|v*gain))
        }
        while let Ok(&(tag,_)) = self.recv.peek() {
            // 第一塊尚未全部入列。保留新世代，直到製作端公布切換。
            if tag > epoch { return Some(self.last); }
            if let Ok((_,v)) = self.recv.pop() {
                if tag == epoch { self.last = v; return Some(v); }
            }
        }
        None
    }
    fn data<T: cpal::Sample + cpal::FromSample<f32>>(&mut self, data: &mut [T], count: usize) {
        self.beat.fetch_add(1, Relaxed);
        let pair=self.pair;
        let lost=if pair==0{playback(data,count,self)}else{playback_pair(data,count,self,pair)};
        if lost > 0 && !self.ending.load(Relaxed) {
            self.errors.fetch_add(lost, Relaxed);
        }
    }
}
pub(super) struct Streams {
    asio: Option<asio::Client>,
    input: Option<cpal::Stream>,
    output: Option<cpal::Stream>,
    pub input_rate: usize,
    pub output_rate: usize,
}
fn busy(e: impl std::fmt::Display) -> String {
    format!("裝置正被其他程式使用或格式不符。請關閉其他音訊程式，取樣率選自動。{e}")
}
impl Streams {
    pub fn open(opts: &Options, input: Option<Input>, output: Option<Output>) -> Res<Self> {
        use cpal::SampleFormat::*;
        let mut s = Self {
            asio: None,
            input: None,
            output: None,
            input_rate: RATE,
            output_rate: RATE,
        };
        if !opts.asio.is_empty() && !drivers().is_empty() {
            let client = asio::Client::open(opts, input, output)?;
            s.input_rate = client.rate();
            s.output_rate = client.rate();
            s.asio = Some(client);
            return Ok(s);
        }
        if let Some(mut feed) = input {
            let (d, c, f) =
                device(true, &opts.input, opts).map_err(|e| format!("輸入無法開啟。{e}"))?;
            let n = c.channels as usize;
            if feed.channel > 2 || (feed.channel != 0 && n < 2) {
                return Err("裝置只有一個聲道，請改選輸入 1。".into());
            }
            s.input_rate = c.sample_rate.0 as usize;
            feed.meter.rate.store(s.input_rate, Relaxed);
            let failed = feed.failed.clone();
            s.input = Some(
                d.build_input_stream_raw(
                    &c,
                    f,
                    move |data, _| match f {
                        F32 => feed.data(data.as_slice::<f32>().unwrap(), n),
                        I16 => feed.data(data.as_slice::<i16>().unwrap(), n),
                        I32 => feed.data(data.as_slice::<i32>().unwrap(), n),
                        _ => unreachable!(),
                    },
                    move |_| failed.store(true, Release),
                    None,
                )
                .map_err(busy)?,
            );
        }
        if let Some(mut feed) = output {
            let (d, c, f) =
                device(false, &opts.output, opts).map_err(|e| format!("輸出無法開啟。{e}"))?;
            let n = c.channels as usize;
            if feed.pair.saturating_add(n.min(2)) > n {
                return Err("輸出聲道超出範圍，請改選 1+2。".into());
            }
            s.output_rate = c.sample_rate.0 as usize;
            feed.fade_len=s.output_rate/200;
            let failed = feed.failed.clone();
            s.output = Some(
                d.build_output_stream_raw(
                    &c,
                    f,
                    move |data, _| match f {
                        F32 => feed.data(data.as_slice_mut::<f32>().unwrap(), n),
                        I16 => feed.data(data.as_slice_mut::<i16>().unwrap(), n),
                        I32 => feed.data(data.as_slice_mut::<i32>().unwrap(), n),
                        _ => unreachable!(),
                    },
                    move |_| failed.store(true, Release),
                    None,
                )
                .map_err(busy)?,
            );
        }
        Ok(s)
    }
    pub fn discard_pending(&mut self){
        if let Some(a)=&mut self.asio {a.discard_pending()}
    }
    pub fn pump(&mut self) -> usize {
        self.asio.as_mut().map_or(0, |c| c.pump())
    }
    pub fn buffer(&self, o: &Options) -> usize {
        self.asio
            .as_ref()
            .map_or(o.frames() as usize, |a| a.frames())
    }
    pub fn play(&mut self) -> Res<()> {
        if let Some(a) = &mut self.asio {
            return a.play();
        }
        if let Some(i) = &self.input {
            i.play().map_err(busy)?
        }
        if let Some(o) = &self.output {
            o.play().map_err(busy)?
        }
        Ok(())
    }
}
pub struct Preview {
    pub opts: Options,
    pub meter: Arc<Meter>,
    stop: Arc<AtomicBool>,
    thread: Option<thread::JoinHandle<()>>,
    pub result: mpsc::Receiver<Res<()>>,
}
impl Preview {
    pub fn start(opts: Options) -> Self {
        let meter = Arc::<Meter>::default();
        let stop = Arc::<AtomicBool>::default();
        let (tx, result) = mpsc::channel();
        let o = opts.clone();
        let done = stop.clone();
        let mut watch = Watch::default();
        let failed = Arc::<AtomicBool>::default();
        let input = Input {
            mic: None,
            channel: o.channel,
            beat: watch.beat.clone(),
            failed: failed.clone(),
            meter: meter.clone(),
        };
        let thread = Some(thread::spawn(move || {
            let run = || -> Res<()> {
                let mut s = Streams::open(&o, Some(input), None)?;
                s.play()?;
                while !done.load(Acquire) {
                    s.pump();
                    if failed.load(Acquire) || watch.stalled(Instant::now()) {
                        return Err("輸入中斷，請檢查裝置占用或連線，再重新按準備。".into());
                    }
                    thread::sleep(Duration::from_millis(10))
                }
                Ok(())
            };
            let _ = tx.send(run());
        }));
        Self {
            opts,
            meter,
            stop,
            thread,
            result,
        }
    }
}
impl Drop for Preview {
    fn drop(&mut self) {
        self.stop.store(true, Release);
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
    }
}

#[test]
fn input_and_meter() -> Res<()> {
    let mut song = Song::default();
    song.tracks[1].arm = true;
    let root = Path::new(".local").join(media::id());
    std::fs::create_dir_all(&root)?;
    let o = Options {
        input: "Line 1/2".into(),
        buffer: 512,
        ..Default::default()
    };
    o.save(&root)?;
    let loaded = Options::load(&root);
    assert!(o == loaded);
    for (i, expected) in [[0.5; 2], [-0.25; 2], [0.5, -0.25]].iter().enumerate() {
        song.tracks[1].input_channel = Some(i);
        let ch = o.routed(&song).channel;
        let (mut tx, mut rx) = RingBuffer::new(2);
        assert!(capture(&[16384i16, -8192], 2, ch, &mut tx));
        assert_eq!(&rx.pop().unwrap(), expected);
    }
    let meter = Arc::new(Meter::default());
    meter.rate.store(48000, Relaxed);
    let mut input = Input {
        mic: None,
        channel: 0,
        meter: meter.clone(),
        failed: Default::default(),
        beat: Default::default(),
    };
    input.data(&vec![0f32; 192000], 2);
    assert!(meter.warn());
    input.data(&[0.123f32, 0.], 2);
    assert!(!meter.warn() && meter.read() == 0.123);
    let mut w = Writer::start(&root, 0, None)?;
    w.push(&[[0.; 2]; 128])?;
    let file = root.join(&w.key);
    assert!(w.close().is_err() && !file.exists() && !root.join("record.json").exists());
    let mut w = Writer::start(&root, 0, None)?;
    w.push(&[[0.00001; 2]; 128])?;
    assert!(w.close().is_ok());
    std::fs::remove_dir_all(root)?;
    Ok(())
}

#[cfg(test)]
#[test]
fn publication_order() {
    let (mut tx,recv) = rtrb::RingBuffer::new(2048);
    let mut out=Output{recv,epoch:Default::default(),seen:0,last:[0.;2],tail:0,fade_len:0,pair:0,
        beat:Default::default(),failed:Default::default(),ending:Default::default(),errors:Default::default()};
    for tag in 1..=300 {
        tx.push((tag,[tag as f32;2])).unwrap();
        assert_eq!(out.read(),Some([(tag-1) as f32;2]));
        out.epoch.store(tag,Release);
        assert_eq!(out.read(),Some([tag as f32;2]));
    }
}

#[cfg(test)]
#[test]
fn simulated_seek_clock() -> Res<()> {
    if std::env::var_os("PERF_CLOCK").is_none(){return Ok(())}
    let p=crate::perf::setup(8,1)?;
    let (ctl,mut g)=Live::new(&p.song,&p.pool,0,false)?;
    let mut missing=0;
    let mut low=usize::MAX;
    for i in 1..=300 {
        let (mut tx,recv)=rtrb::RingBuffer::new(16384);
        let mut out=Output{recv,epoch:Default::default(),seen:0,last:[0.;2],tail:0,fade_len:240,pair:0,
            beat:Default::default(),failed:Default::default(),ending:Default::default(),errors:Default::default()};
        let frames=1200.max((g.reserve(RATE)+240).min(5760));
        for _ in 0..frames {tx.push((0,[0.25;2])).unwrap()}
        let pos=(i*7919)%380000;
        let t=Instant::now();
        g.rewind_begin(pos);
        let mut read=0;
        let mut block=[[0.;2];BLOCK];
        loop {
            let done=g.prime_step();
            if done {g.process(pos,&mut block,&[])}
            let now=(t.elapsed().as_secs_f64()*48000.) as usize;
            for _ in read..now {if out.read().is_none(){missing+=1}}
            read=now;
            if done{break}
        }
        low=low.min(out.recv.slots());
        for v in block{tx.push((1,v)).unwrap()}
        out.epoch.store(1,Release);
        for _ in 0..240{assert!(out.read().is_some())}
        for v in block{assert_eq!(out.read(),Some(v))}
    }
    for j in 0..50 {
        ctl.set_cycle(Some((0,4096)));
        g.rewind_begin(j*512);
        assert!(!g.prime_step());
        ctl.seek(1000);ctl.seek(2000);ctl.set_cycle(None);
        while !g.prime_step(){}
        assert_eq!(ctl.take_seek(),Some(2000));
        assert_eq!(ctl.cycle(),None);
        g.rewind_begin(2000);
        assert!(!g.prime_step());
        g.stop()?;
    }
    println!("clock missing={missing} min={low}");
    assert_eq!(missing,0);Ok(())
}
