// SPDX-License-Identifier: AGPL-3.0-only
//! UI → 最新完整快照 → 背景建圖 → 區塊邊界切換 → 背景回收。
//! CPAL 回呼仍只搬運 PCM。混音執行緒不等待建圖，也不負責釋放舊圖。
use super::*;
use std::ptr;
use std::sync::atomic::{AtomicPtr, AtomicU64};
const FADE: usize = RATE / 200;
const CACHE: usize = 4 * BLOCK;

struct Request {
    rev: u64,
    song: Song,
    pool: Pool,
}
#[derive(Default)]
struct Shared {
    seek:AtomicUsize,
    loop_a:AtomicUsize,
    loop_b:AtomicUsize,
    click:AtomicBool,
    latest: AtomicPtr<Request>,
    serial: AtomicU64,
    cursor: AtomicUsize,
    closed: AtomicBool,
    deferred: AtomicBool,
    error: Arc<AtomicBool>,
}
impl Shared {
    fn exchange(&self, next: *mut Request) -> Option<Box<Request>> {
        let old = self.latest.swap(next, AcqRel);
        // 指標只來自 Box::into_raw。交換者獨佔前一個值，從不用 load 解參照。
        if old.is_null() {
            None
        } else {
            Some(unsafe { Box::from_raw(old) })
        }
    }
}
impl Drop for Shared {
    fn drop(&mut self) {
        self.exchange(ptr::null_mut());
    }
}
#[derive(Clone)]
pub struct Control {
    shared: Arc<Shared>,
    pub error: Arc<AtomicBool>,
}
impl Control {
    pub fn seek(&self,at:usize){self.shared.seek.store(at+1,Release)}
    pub(super) fn take_seek(&self)->Option<usize>{self.shared.seek.swap(0,AcqRel).checked_sub(1)}
    pub fn set_cycle(&self,range:Option<(usize,usize)>){
        let (a,b)=range.unwrap_or_default();
        self.shared.loop_a.store(a,Relaxed);
        self.shared.loop_b.store(b,Release);
    }
    pub(super) fn cycle(&self)->Option<(usize,usize)>{
        let b=self.shared.loop_b.load(Acquire);
        let a=self.shared.loop_a.load(Relaxed);
        (b>a).then_some((a,b))
    }
    pub fn click(&self,v:bool){self.shared.click.store(v,Release)}
    pub(super) fn clicking(&self)->bool{self.shared.click.load(Acquire)}
    pub(super) fn new() -> Self {
        let shared = Arc::<Shared>::default();
        Self {
            error: shared.error.clone(),
            shared,
        }
    }
    // 單一 UI 寫入者。覆蓋尚未開始的拖曳，不會漏掉其他旋鈕或撤銷操作。
    pub fn deferred(&self) -> bool {
        self.shared.deferred.load(Acquire)
    }
    pub fn update(&self, song: &Song, pool: &Pool) -> u64 {
        let rev = self.shared.serial.fetch_add(1, Relaxed) + 1;
        let request = Box::new(Request {
            rev,
            song: song.clone(),
            pool: pool.clone(),
        });
        self.shared.exchange(Box::into_raw(request));
        rev
    }
}

type Loaded = std::collections::BTreeSet<(usize,usize)>;
fn compatible(a: &Song, b: &Song, loaded: &Loaded) -> bool {
    let monitor = a.tracks.iter().any(|t| t.monitor);
    a.tracks.len() == b.tracks.len()
        && a.tracks.iter().zip(&b.tracks).enumerate().all(|(i,(a, b))| {
            a.kind == b.kind
                && a.output == b.output
                && a.key == b.key
                && a.monitor == b.monitor
                && a.clips == b.clips
                && a.curve == b.curve
                && a.frozen.is_some() == b.frozen.is_some()
                && a.sends.len() == b.sends.len()
                && a.sends
                    .iter()
                    .zip(&b.sends)
                    .all(|(x, y)| x.to == y.to && x.pre == y.pre)
                && a.fx.len() == b.fx.len()
                && a.fx.iter().zip(&b.fx).enumerate().all(|(j,(x, y))| {
                    x.editor_id == y.editor_id
                        && (x.bypass == y.bypass || (!monitor && loaded.contains(&(i,j))
                            && matches!(&x.effect,Effect::Vst(v) if v.uid != suite::PITCH_UID)))
                        && x.automation == y.automation
                        && match (&x.effect, &y.effect) {
                            (Effect::Core(i, v), Effect::Core(j, w)) => {
                                i == j && v.len() == w.len()
                            }
                            (Effect::Gain(_), Effect::Gain(_))
                            | (Effect::Duck(_), Effect::Duck(_)) => true,
                            (Effect::Vst(p), Effect::Vst(q)) => p == q || (
                                suite::core_id(&p.uid).is_some() && p.uid == q.uid && p.aux == q.aux
                                && p.pitch_file.is_none() && q.pitch_file.is_none()
                                && p.params.len() == q.params.len()
                                && p.params.iter().zip(&q.params).all(|((id,_,v),(other,_,w))| {
                                    id == other && (0.0..=1.0).contains(v) && (0.0..=1.0).contains(w)
                                        && (v == w || !x.automation.contains_key(id))
                                })
                            ),
                            (x, y) => x == y,
                        }
                })
        })
}

// 分開處理軌上現有素材與麥克風，監聽捷徑不改變伴奏的效果或對齊。
struct Mix {
    play: Graph,
    monitor: Option<Graph>,
    cache: Vec<Frame>,
    first: usize,
    next: usize,
    end: usize,
}
impl Mix {
    fn build(
        song: &Song,
        pool: &Pool,
        full: bool,
        spares: &mut vst::Spares,
        transport: vst::Transport,
    ) -> Result<Self, String> {
        // 作用中視窗已持有完整長歌。只建同配置的空白實例，避免重讀數百 MB。
        let mut shadow;
        let playback = if vst::pitch_open(song) {
            shadow = song.clone();
            for slot in shadow.tracks.iter_mut().flat_map(|t| &mut t.fx) {
                if slot.editor_id != 0 && vst::has_pitch_editor(slot.editor_id) {
                    if let Effect::Vst(v) = &mut slot.effect {
                        if v.uid == suite::PITCH_UID {
                            v.blob.clear();
                            v.pitch_file = None;
                        }
                    }
                }
            }
            &shadow
        } else {
            song
        };
        let mut play = Graph::build(playback, pool,true,spares)?;
        play.transport = transport;
        play.bind_editors()?;
        let monitor = if song.tracks.iter().any(|t| t.monitor) {
            let mut m = song.clone();
            for t in &mut m.tracks {
                t.clips.clear();
                if !full {
                    for s in &mut t.fx {
                        if matches!(s.effect, Effect::Core(2 | 4 | 5 | 6, _))
                            || matches!(&s.effect,Effect::Vst(v) if matches!(suite::core_id(&v.uid),Some(2|4|5|6)))
                        {
                            s.bypass = true;
                        }
                    }
                }
            }
            let mut graph = Graph::new(&m, pool)?;
            graph.transport = transport;
            Some(graph)
        } else {
            None
        };
        // 靜音不能讓播放提早停止，否則無法在同一段解除靜音。
        let end = song
            .tracks
            .iter()
            .flat_map(|t| &t.clips)
            .map(Clip::end)
            .max()
            .unwrap_or(0);
        Ok(Self {
            play,
            monitor,
            cache: vec![[0.; 2]; CACHE],
            first: 0,
            next: 0,
            end,
        })
    }
    fn prime(&mut self, at: usize) {
        self.play.prime(at);
        self.first = at;
        self.next = at;
    }
    fn failed(&self) -> bool {
        self.play.plugin_error || self.monitor.as_ref().is_some_and(|m| m.plugin_error)
    }
    fn warm(&mut self, shared: &Shared) {
        // 從目前位置的前一區塊預熱，填滿 PDC 後持續追上裝置時鐘。
        // 暫存切換點後的訊號，交叉淡化時不用同時跑兩條重型播放鏈。
        let at = shared.cursor.load(Acquire).saturating_sub(BLOCK);
        self.prime(at);
        loop {
            let cursor = shared.cursor.load(Acquire);
            if cursor < at
                || self.next >= cursor + 2 * BLOCK
                || shared.closed.load(Acquire)
                || self.failed()
            {
                break;
            }
            let i = self.next % CACHE;
            let n = BLOCK.min(CACHE - i);
            self.play
                .render(self.next + self.play.latency, &mut self.cache[i..i + n]);
            self.next += n;
            self.first = self.first.max(self.next.saturating_sub(CACHE));
        }
    }
    fn process(&mut self, cursor: usize, out: &mut [Frame], mic: &[Frame]) {
        let cached = self.next.saturating_sub(cursor).min(out.len());
        for (j, x) in out[..cached].iter_mut().enumerate() {
            *x = self.cache[(cursor + j) % CACHE];
        }
        if cached < out.len() {
            self.play
                .render(cursor + cached + self.play.latency, &mut out[cached..]);
        }
        if let Some(m) = &mut self.monitor {
            let mut mon = [[0.; 2]; BLOCK];
            m.process(cursor, &mut mon[..out.len()], mic);
            for (x, y) in out.iter_mut().zip(mon) {
                x[0] += y[0];
                x[1] += y[1];
            }
        }
    }
}

struct Change {
    request: Box<Request>,
    mix: Option<Mix>,
    retry: bool,
}
type Packet = Box<Change>;
fn builder(
    shared: Arc<Shared>,
    mut loaded: Loaded,
    mut prev: Song,
    mut pool: Pool,
    full: bool,
    transport: vst::Transport,
    mut ready: rtrb::Producer<Packet>,
    mut retired: rtrb::Consumer<Packet>,
) {
    let mut spares=vst::Spares::default();
    let mut incoming = None;
    let mut busy = false;
    let mut retry = None;
    while !shared.closed.load(Acquire) {
        if let Ok(change) = retired.pop() {
            busy = false;
            if change.retry {
                retry = Some(change.request);
            } else {
                if let Some(next) = incoming.take() { loaded = next; }
                prev = change.request.song;
                pool = change.request.pool;
            }
            if let Some(old)=change.mix {
                #[cfg(test)] let start=Instant::now();
                old.play.retire(&mut spares);
                spares.trim(&prev);
                #[cfg(test)] crate::perf::log("retire",start);
            }
        }
        if !busy {
            if let Some(request) = shared.exchange(ptr::null_mut()).or(retry.take()) {
                let refs_same = pool.len() == request.pool.len()
                    && pool
                        .iter()
                        .all(|(k, v)| request.pool.get(k).is_some_and(|x| Arc::ptr_eq(x, v)));
                incoming = None;
                let mix = if refs_same && compatible(&prev, &request.song, &loaded) {
                    None
                } else {
                    // 開著 Pitch 時，重建會改變預熱位置、重複送音或切斷收音。
                    // 保留專案修改，下次播放直接以最新拓撲建圖。
                    if vst::pitch_open(&prev) || vst::pitch_open(&request.song) {
                        shared.deferred.store(true, Release);
                        continue;
                    }
                    let Ok(mut mix) = Mix::build(&request.song, &request.pool, full, &mut spares, transport)
                    else {
                        shared.error.store(true, Release);
                        continue;
                    };
                    #[cfg(test)] let stamp=std::time::Instant::now();
                    mix.warm(&shared);
                    #[cfg(test)] crate::perf::log("warm",stamp);
                    if mix.failed() {
                        shared.error.store(true, Release);
                        continue;
                    }
                    incoming = Some(mix.play.loaded());
                    Some(mix)
                };
                shared.deferred.store(false, Release);
                shared.error.store(false, Release);
                let packet = Box::new(Change {
                    request,
                    mix,
                    retry: false,
                });
                busy = ready.push(packet).is_ok();
                continue;
            }
        }
        thread::sleep(Duration::from_millis(1));
    }
}

pub struct Live {
    shared: Arc<Shared>,
    ready: rtrb::Consumer<Packet>,
    retired: rtrb::Producer<Packet>,
    mix: Mix,
    fading: Option<Packet>,
    phase: usize,
    revision: u64,
    prime_recent: [Duration; 8],
    prime_count: usize,
    prime_started: Instant,
    worker: Option<thread::JoinHandle<()>>,
}
impl Live {
    pub fn new(
        song: &Song,
        pool: &Pool,
        at: usize,
        full_monitor: bool,
    ) -> Result<(Control, Self), String> {
        let ctl = Control::new();
        let engine = Self::start(&ctl, song, pool, at, full_monitor, Default::default())?;
        Ok((ctl, engine))
    }
    pub(super) fn start(
        ctl: &Control,
        song: &Song,
        pool: &Pool,
        at: usize,
        full: bool,
        transport: vst::Transport,
    ) -> Result<Self, String> {
        let mut mix = Mix::build(song, pool, full, &mut vst::Spares::default(), transport)?;
        mix.play.attach_editors(true);
        let started = Instant::now();
        mix.prime(at);
        let cost = started.elapsed();
        let shared = ctl.shared.clone();
        shared.cursor.store(at, Release);
        let (tx, ready) = RingBuffer::new(1);
        let (retired, rx) = RingBuffer::new(1);
        let (state, initial, refs) = (shared.clone(), song.clone(), pool.clone());
        let loaded = mix.play.loaded();
        let worker = thread::Builder::new()
            .name("混音圖".into())
            .spawn(move || builder(state, loaded, initial, refs, full, transport, tx, rx))
            .map_err(|e| e.to_string())?;
        Ok(Self {
            prime_recent: [cost;8],
            prime_count: 0,
            prime_started: started,
            shared,
            ready,
            retired,
            mix,
            fading: None,
            phase: 0,
            revision: 0,
            worker: Some(worker),
        })
    }
    pub fn stop(&mut self) -> Result<(), String> {
        self.mix.play.stop();
        if let Some(m) = &mut self.mix.monitor {
            m.stop();
        }
        if self.failed() {
            return Err("外掛音訊處理失敗".into());
        }
        Ok(())
    }
    pub fn revision(&self) -> u64 {
        self.revision
    }
    pub fn latency(&self) -> usize {
        self.mix.play.latency
    }
    pub(super) fn end(&self) -> usize {
        self.mix.end
    }
    pub(super) fn peaks(&self) -> &[f32] {
        &self.mix.play.peaks
    }
    pub(super) fn failed(&self) -> bool {
        self.mix.failed()
    }
    fn recycle(&mut self, packet: Packet) {
        // 背景端收回前一包才會送下一包，回收佇列一定保留一格。
        assert!(self.retired.push(packet).is_ok());
    }
    pub(crate) fn reserve(&self, rate: usize) -> usize {
        let cost = self.prime_recent.iter().max().unwrap().as_secs_f64();
        (cost * 1.5 * rate as f64).ceil() as usize
    }
    pub(crate) fn rewind(&mut self, cursor: usize) {
        self.rewind_begin(cursor);
        while !self.prime_step() {}
    }
    pub(crate) fn prime_step(&mut self) -> bool {
        if !self.mix.play.prime_step() { return false; }
        self.prime_recent[self.prime_count % 8] = self.prime_started.elapsed();
        self.prime_count = self.prime_count.wrapping_add(1);
        true
    }
    pub(crate) fn rewind_begin(&mut self, cursor: usize) {
        self.prime_started = Instant::now();
        if let Some(old) = self.fading.take() {
            self.recycle(old);
        }
        self.mix.play.rewind_begin(cursor);
        self.mix.first = cursor;
        self.mix.next = cursor;
        self.shared.cursor.store(cursor, Release);
    }
    fn accept(&mut self, cursor: usize) {
        if self.fading.is_some() {
            return;
        }
        let Ok(mut change) = self.ready.pop() else {
            return;
        };
        if let Some(new) = &mut change.mix {
            if cursor < new.first || cursor > new.next {
                // 循環跳回或作業系統長時間搶占，不能播放過期的補償資料。
                change.retry = true;
                self.recycle(change);
                return;
            }
            std::mem::swap(&mut self.mix, new);
            self.mix.play.attach_editors(true);
            new.play.attach_editors(false);
            self.revision = change.request.rev;
            self.fading = Some(change);
            self.phase = 0;
        } else {
            self.mix.play.controls(&change.request.song, false);
            if let Some(m) = self.mix.monitor.as_mut() {
                m.controls(&change.request.song, false);
            }
            self.revision = change.request.rev;
            self.recycle(change);
        }
    }
    pub fn process(&mut self, mut cursor: usize, out: &mut [Frame], mut mic: &[Frame]) {
        for chunk in out.chunks_mut(BLOCK) {
            let n = chunk.len();
            let (input, tail) = mic.split_at(n.min(mic.len()));
            mic = tail;
            self.shared.cursor.store(cursor, Release);
            self.accept(cursor);
            self.mix.process(cursor, chunk, input);
            if let Some(old) = &mut self.fading {
                let count = n.min(FADE - self.phase);
                let mut buf = [[0.; 2]; FADE];
                old.mix
                    .as_mut()
                    .unwrap()
                    .process(cursor, &mut buf[..count], input);
                for j in 0..count {
                    let x = (self.phase + j) as f32 / (FADE - 1) as f32;
                    let w = x * x * (3. - 2. * x);
                    for k in 0..2 {
                        chunk[j][k] = buf[j][k] * (1. - w) + chunk[j][k] * w;
                    }
                }
                self.phase += count;
                if self.phase == FADE {
                    let done = self.fading.take().unwrap();
                    self.recycle(done);
                }
            }
            cursor += n;
            self.shared.cursor.store(cursor, Release);
        }
    }
}
impl Drop for Live {
    fn drop(&mut self) {
        self.shared.closed.store(true, Release);
        if let Some(w) = self.worker.take() {
            let _ = w.join();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // 固定模擬裝置的下一個邊界，讓背景端有時間建圖，不依賴 CI 機器速度。
    fn wait_for(mut predicate: impl FnMut() -> bool) {
        let limit = Instant::now() + Duration::from_secs(5);
        while !predicate() {
            assert!(Instant::now() < limit, "背景建圖沒有回應");
            thread::sleep(Duration::from_millis(1));
        }
    }

    #[test]
    fn latest_drag_ramps_and_recovers_from_feedback() -> Res<()> {
        let mut song = Song::default();
        song.tracks[1].monitor = true;
        song.tracks[1].fx.push(Insert::on(Effect::Gain(0.)));
        let pool = Pool::new();
        let (ctl, mut engine) = Live::new(&song, &pool, 0, false)?;
        let mic = [[0.5; 2]; BLOCK];
        let mut out = [[0.; 2]; BLOCK];
        let mut cursor = 0;
        let mut last = 0.5f32;
        for i in 0..2000 {
            song.tracks[1].db = -(i % 16) as f32;
            ctl.update(&song, &pool);
        }
        song.tracks[1].db = -6.;
        song.tracks[1].pan = 1.;
        song.tracks[1].invert = true;
        song.tracks[1].fx[0].effect = Effect::Gain(-3.);
        let rev = ctl.update(&song, &pool);
        for _ in 0..2 {
            wait_for(|| engine.ready.slots() > 0);
            engine.process(cursor, &mut out, &mic);
            cursor += BLOCK;
            for x in out {
                assert!((x[1] - last).abs() < 0.01);
                last = x[1];
            }
            if engine.revision() == rev {
                break;
            }
        }
        assert_eq!(engine.revision(), rev);
        assert_eq!(out[BLOCK - 1][0], 0.);
        assert!((last + gain(-9.) * 0.5).abs() < 1e-6);
        let mut bad = song.clone();
        bad.tracks[1].key = Some(1);
        ctl.update(&bad, &pool);
        wait_for(|| ctl.error.load(Acquire));
        engine.process(cursor, &mut out, &mic);
        assert_eq!(engine.revision(), rev);
        assert_eq!(out[0][1], last);
        song.tracks[1].mute = true;
        let rev = ctl.update(&song, &pool);
        wait_for(|| engine.ready.slots() > 0);
        engine.process(cursor + BLOCK, &mut out, &mic);
        assert!(!ctl.error.load(Acquire));
        assert_eq!(engine.revision(), rev);
        assert_eq!(out[BLOCK - 1], [0.; 2]);
        Ok(())
    }

    #[test]
    fn compensated_switch_and_clip_move_across_small_buffers() -> Res<()> {
        let dir = std::env::temp_dir().join(media::id());
        std::fs::create_dir(&dir)?;
        let samples: Vec<_> = (0..RATE)
            .map(|i| [(i as f32 * 0.023).sin() * 0.25; 2])
            .collect();
        let (file, audio) = codec::store(&dir, &samples)?;
        let pool = Pool::from([(file.clone(), audio)]);
        let mut song = Song::default();
        song.add(file, RATE, false, 0);
        let mut at = 2048;
        let (ctl, mut engine) = Live::new(&song, &pool, at, false)?;
        let mut buf = [[0.; 2]; 128];
        for shift in [0, 137, 0] {
            song.tracks[0].clips[0].at = shift;
            song.tracks[0].fx = vec![Insert::on(Effect::Delay(1379))];
            song.tracks[0].fx[0].bypass = shift != 0;
            let rev = ctl.update(&song, &pool);
            wait_for(|| engine.ready.slots() > 0);
            for b in 0..14 {
                engine.process(at, &mut buf, &[]);
                assert_eq!(engine.revision(), rev);
                assert_eq!(engine.latency(), if shift == 0 { 1379 } else { 0 });
                for (j, x) in buf.iter().enumerate() {
                    if b >= 2 || rev == 1 {
                        assert!((x[0] - samples[at + j - shift][0]).abs() < 1e-6);
                    }
                }
                at += buf.len();
            }
        }
        drop(engine);
        drop(ctl);
        drop(pool);
        std::fs::remove_dir_all(dir)?;
        Ok(())
    }

    #[test]
    fn monitor_bypass_and_playback_automation_are_independent() -> Res<()> {
        let dir = std::env::temp_dir().join(media::id());
        std::fs::create_dir(&dir)?;
        let samples: Vec<_> = (0..12000)
            .map(|i| [(i as f32 * 0.063).sin() * 0.2; 2])
            .collect();
        let (file, audio) = codec::store(&dir, &samples)?;
        let pool = Pool::from([(file.clone(), audio)]);
        let mut song = Song::default();
        song.add(file, samples.len(), false, 0);
        song.tracks[1].monitor = true;
        song.tracks[0].curve = vec![(0, -1.), (513, -6.), (10001, 0.)];
        let mut slot = Insert::on(Effect::Core(3, fx::params(3).iter().map(|p| p.3).collect()));
        slot.automation
            .insert(2, vec![(0, -30.), (7101, -6.), (8100, -42.)]);
        song.tracks[0].fx = vec![Insert::on(Effect::Delay(97)), slot];
        song.tracks[MAIN].fx = [2, 4, 5, 6]
            .map(|id| Insert::on(Effect::Core(id, vec![])))
            .to_vec();
        let expected = codec::mix(&song, &pool, MAIN)?;
        assert!(expected.iter().any(|x| x[0].abs() > 0.001));
        for full in [false, true] {
            let (_ctl, mut engine) = Live::new(&song, &pool, 0, full)?;
            let monitor = engine.mix.monitor.as_ref().unwrap();
            assert_eq!(monitor.latency == engine.latency(), full);
            let mut rendered = vec![[0.; 2]; samples.len()];
            let block = if full { 1024 } else { 127 };
            for (i, b) in rendered.chunks_mut(block).enumerate() {
                engine.process(i * block, b, &[]);
            }
            let diff = rendered
                .iter()
                .zip(&expected)
                .map(|(a, b)| (a[0] - b[0]).abs())
                .fold(0f32, f32::max);
            assert!(diff < 1e-6, "自動化或監聽改變播放結果 {diff}");
        }
        let mut voice = Song::default();
        voice.tracks[1].monitor = true;
        voice.tracks[1].fx = song.tracks[MAIN].fx.clone();
        for full in [false, true] {
            let (_, mut engine) = Live::new(&voice, &pool, 0, full)?;
            let mut block = [[0.; 2]; 128];
            engine.process(0, &mut block, &[[0.125; 2]; 128]);
            assert_eq!(block[0], if full { [0.; 2] } else { [0.125; 2] });
        }
        drop(pool);
        std::fs::remove_dir_all(dir)?;
        Ok(())
    }
}

#[test]
fn compatibility_guards()->Res<()>{
    let mut a=Song::default();
    let state=vst::fixture("Vocal Squeezer")?;
    let id=state.params[0].0;
    a.tracks[0].fx.push(Insert::on(Effect::Vst(state)));
    let mut b=a.clone();
    let loaded=Loaded::from([(0,0)]);
    b.tracks[0].fx[0].bypass=true;
    assert!(!compatible(&a,&b,&Loaded::new()));
    assert!(compatible(&a,&b,&loaded));
    a.tracks[0].monitor=true;b.tracks[0].monitor=true;
    assert!(!compatible(&a,&b,&loaded));
    b=a.clone();
    if let Effect::Vst(v)=&mut b.tracks[0].fx[0].effect {v.params[0].2=0.1234}
    assert!(compatible(&a,&b,&loaded));
    for s in [&mut a,&mut b]{s.tracks[0].fx[0].automation.insert(id,vec![(0,0.5)]);}
    assert!(!compatible(&a,&b,&loaded));
    for uid in [suite::PITCH_UID,"third-party"]{
        for s in [&mut a,&mut b]{
            let f=&mut s.tracks[0].fx[0];f.automation.clear();
            if let Effect::Vst(v)=&mut f.effect{v.uid=uid.into()}
        }
        assert!(!compatible(&a,&b,&loaded));
    }
    Ok(())
}

#[test]
fn magnet_live_controls() -> Res<()> {
    let state=vst::fixture("Pitch Magnet")?;
    let mut song=Song::default();
    song.tracks[1].fx.push(Insert::on(Effect::Vst(state)));
    let pool=Pool::new();
    let mut mix=Mix::build(&song,&pool,false,&mut vst::Spares::default(),vst::Transport::default())?;
    let loaded=mix.play.loaded();
    let mut next=song.clone();
    let mut rebuilds=0;
    for i in 0..100 {
        let slot=&mut next.tracks[1].fx[0];
        if let Effect::Vst(v)=&mut slot.effect {
            v.params.iter_mut().find(|p|p.1=="修音速度").unwrap().2=i as f64/100.;
        }
        slot.bypass=i>=50;
        rebuilds+=usize::from(!compatible(&song,&next,&loaded));
        mix.play.controls(&next,false);
        let mut out=[[0.;2];BLOCK];
        mix.process(i*BLOCK,&mut out,&[]);
        assert!(!mix.play.plugin_error);
        song=next.clone();
    }
    assert_eq!(rebuilds,0);
    song.tracks[1].monitor=true;
    song.tracks[1].fx[0].bypass=false;
    let build=|s:&Song|Mix::build(s,&pool,false,&mut vst::Spares::default(),vst::Transport::default());
    let wet=build(&song)?.monitor.unwrap().latency;
    song.tracks[1].fx.clear();
    let dry=build(&song)?.monitor.unwrap().latency;
    println!("magnet rebuilds={rebuilds} monitor {dry} -> {wet}");
    assert_eq!(wet,dry+480);
    Ok(())
}
