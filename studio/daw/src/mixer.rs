use super::*;
use timeline::{Region, Shape, Timeline};
type Block = [Frame; BLOCK];

struct Delay {
    line: Vec<Frame>,
    pos: usize,
}
impl Delay {
    fn new(n: usize) -> Self {
        Self {
            line: vec![[0.; 2]; n],
            pos: 0,
        }
    }
    fn reset(&mut self) {
        self.line.fill([0.; 2]);
        self.pos = 0;
    }
    fn tick(&mut self, x: Frame) -> Frame {
        if self.line.is_empty() {
            return x;
        }
        let y = std::mem::replace(&mut self.line[self.pos], x);
        self.pos = (self.pos + 1) % self.line.len();
        y
    }
}
// 5 ms 線性淡化。連續操作由當下的值接續，沒有區塊邊界跳階。
#[derive(Clone, Copy)]
struct Ramp {
    current: f32,
    target: f32,
    step: f32,
    left: usize,
}
impl Ramp {
    fn new(x: f32) -> Self {
        Self {
            current: x,
            target: x,
            step: 0.,
            left: 0,
        }
    }
    fn aim(&mut self, x: f32) {
        if x != self.target {
            self.target = x;
            self.left = RATE / 200;
            self.step = (x - self.current) / self.left as f32;
        }
    }
    #[inline]
    fn next(&mut self) -> f32 {
        if self.left != 0 {
            self.left -= 1;
            self.current = if self.left == 0 {
                self.target
            } else {
                self.current + self.step
            };
        }
        self.current
    }
}
struct Bypass {
    dry: Delay,
    wet: Ramp,
}
impl Bypass {
    fn new(delay: usize) -> Self {
        Self { dry: Delay::new(delay), wet: Ramp::new(1.) }
    }
    fn aim(&mut self, bypass: bool) {
        let target = if bypass { 0. } else { 1. };
        if self.wet.target != target {
            self.wet.target = target;
            self.wet.left = RATE / 100;
            self.wet.step = (target - self.wet.current) / self.wet.left as f32;
        }
    }
    fn run(&mut self, host: &mut vst::Host, x: &mut [Frame], key: &[Frame], clock: vst3_host::plugin::BlockTransport) {
        // 即使完全濕聲也保持乾聲對齊，切換時不改變全圖 PDC。
        let mut dry = [[0.; 2]; BLOCK];
        for (y, &v) in dry.iter_mut().zip(x.iter()) { *y = self.dry.tick(v); }
        host.run_at(x, key, clock);
        if self.wet.left == 0 && self.wet.current == 1. { return; }
        for (v, d) in x.iter_mut().zip(dry) {
            let w = self.wet.next();
            if w == 0. { *v = d; }
            else if w != 1. { for c in 0..2 { v[c] = v[c]*w + d[c]*(1.-w); } }
        }
    }
}
enum Proc {
    Vst(Box<vst::Host>, Bypass),
    Delay(Delay),
    Gain(fx::Slot),
    Level(Ramp),
    Duck(Ramp),
}
struct Edge {
    from: usize,
    pre: bool,
    side: bool,
    send: Option<usize>,
    g: Ramp,
    delay: Delay,
}
// JUCE 會把連續曲線吸附到旋鈕刻度。按樣本數累計量化誤差，讓相鄰刻度的
// 平均值跟隨原始曲線，交由核心既有的平滑器處理。開關與列舉不做插值。
struct Quantizer {
    steps: f64,
    residual: f64,
}
impl Quantizer {
    fn next(&mut self, value: f32, frames: usize) -> f32 {
        let x = value as f64 * self.steps;
        let n = frames as f64;
        let step = (x + self.residual / n).round().clamp(x.floor(), x.ceil());
        self.residual += (x - step) * n;
        (step / self.steps) as f32
    }
}
struct Lane {
    quantizers: std::collections::BTreeMap<(usize, u32), Quantizer>,
    clips: Timeline,
    local: Delay,
    inputs: Vec<Edge>,
    slots: Vec<(Proc, Delay, usize, usize)>,
    latency: usize,
    track: Track,
    polarity: Ramp,
    volume: Ramp,
    pan: Ramp,
}
pub struct Graph {
    bpm: u32,
    pub transport: vst::Transport,
    order: Vec<usize>,
    lanes: Vec<Option<Lane>>,
    pre: Vec<Block>,
    post: Vec<Block>,
    pub peaks: Vec<f32>,
    pub latency: usize,
    priming: (usize, usize),
    pub tap: usize,
    pub plugin_error: bool,
}
fn add(to: &mut Frame, x: Frame, g: f32) {
    to[0] += g * x[0];
    to[1] += g * x[1]
}
// 效果參數的控制時鐘固定在歌曲時間軸，每毫秒更新，遇到控制點精確切段。
// 以效果實際收到訊號的位置為準，與音效卡或匯出緩衝長度無關。
fn automation_span(slot: &Insert, at: usize, available: usize) -> (usize, usize) {
    const STEP: usize = RATE / 1000;
    let mut time = at / STEP * STEP;
    let mut count = available.min(STEP - (at - time));
    for points in slot.automation.values() {
        let p = points.partition_point(|&(t, _)| t <= at);
        if p > 0 {
            time = time.max(points[p - 1].0);
        }
        if let Some(&(t, _)) = points.get(p) {
            count = count.min(t - at);
        }
    }
    (time, count)
}

impl Graph {
    pub fn new(song: &Song, pool: &Pool) -> Result<Self, String> {
        Self::build(song, pool, true, &mut vst::Spares::default())
    }
    pub fn check(song: &Song, pool: &Pool) -> Result<(), String> {
        Self::build(song, pool, false, &mut vst::Spares::default()).map(drop)
    }
    pub fn retire(self,spares:&mut vst::Spares) {
        for lane in self.lanes.into_iter().flatten(){
            for (proc,_,j,_) in lane.slots {
                if let (Proc::Vst(host,_), Effect::Vst(s))=(proc,&lane.track.fx[j].effect) {
                    spares.put(s,lane.track.key.is_some(),host);
                }
            }
        }
    }
    pub fn build(song: &Song, pool: &Pool, plugins: bool, spares:&mut vst::Spares) -> Result<Self, String> {
        let n = song.tracks.len();
        if n <= MAIN || n > 256 || song.tracks[MAIN].kind != Kind::Main {
            return Err("軌道結構不符".into());
        }
        let mut edges = vec![vec![]; n];
        let mut next = vec![vec![]; n];
        let mut indeg = vec![0; n];
        let mut connect = |i: usize,
                           j: usize,
                           pre: bool,
                           side: bool,
                           send: Option<usize>|
         -> Result<(), String> {
            if i >= n || j >= n || i == MAIN || (!side && song.tracks[j].kind == Kind::Audio) {
                return Err("路由目標不合法".into());
            }
            edges[j].push((i, pre, side, send));
            next[i].push(j);
            indeg[j] += 1;
            Ok(())
        };
        for (i, t) in song.tracks.iter().enumerate() {
            if let Some(j) = t.output {
                connect(i, j, false, false, None)?
            }
            for (k, s) in t.sends.iter().enumerate() {
                connect(i, s.to, s.pre, false, Some(k))?
            }
            if let Some(k) = t.key {
                connect(k, i, false, true, None)?
            }
        }
        let mut order: Vec<_> = (0..n).filter(|&i| indeg[i] == 0).collect();
        let mut p = 0;
        while p < order.len() {
            for &j in &next[order[p]] {
                indeg[j] -= 1;
                if indeg[j] == 0 {
                    order.push(j)
                }
            }
            p += 1
        }
        if order.len() != n {
            return Err("這樣會造成回授，已取消連線".into());
        }
        let mut rank = vec![0; n];
        for (r, &i) in order.iter().enumerate() {
            rank[i] = r
        }
        let mut routes = Vec::new();
        let mut lanes: Vec<Option<Lane>> = (0..n).map(|_| None).collect();
        for &i in &order {
            let t = &song.tracks[i];
            let mut slots = vec![];
            let mut quantizers = std::collections::BTreeMap::new();
            let mut offset = 0;
            for (index, s) in t.fx.iter().enumerate().filter(|(_, s)| !s.bypass) {
                let (proc, lat) = match s.effect {
                    Effect::Vst(ref state) => {
                        if !plugins {
                            continue;
                        }
                        let Some(host) =
                            vst::Host::acquire(state, t.key.is_some(),spares).map_err(|e| e.to_string())?
                        else {
                            continue;
                        };
                        if let Some(id) = suite::core_id(&state.uid).filter(|_| !s.automation.is_empty()) {
                            for ((name, min, max, _), (step, unit)) in fx::params(id).into_iter().zip(fx::steps(id)) {
                                if step <= 0. || (step == 1. && unit.is_empty()) { continue; }
                                if let Some((key, _, _)) = state.params.iter().find(|p| p.1 == name && s.automation.contains_key(&p.0)) {
                                    quantizers.insert((index, *key), Quantizer {
                                        steps: ((max - min) / step).round() as f64,
                                        residual: 0.,
                                    });
                                }
                            }
                        }
                        let delay = host.latency;
                        (Proc::Vst(Box::new(host), Bypass::new(delay)), delay)
                    }
                    Effect::Core(0, ref v) if v.len() <= 1 => (
                        Proc::Level(Ramp::new(gain(v.first().copied().unwrap_or(0.)))),
                        0,
                    ),
                    Effect::Core(id, ref v) => {
                        let f = fx::Slot::new(id, v)?;
                        let d = f.latency();
                        (Proc::Gain(f), d)
                    }
                    Effect::Gain(db) => (Proc::Level(Ramp::new(gain(db))), 0),
                    Effect::Duck(a) => (Proc::Duck(Ramp::new(a)), 0),
                    Effect::Delay(d) if d <= RATE * 2 => (Proc::Delay(Delay::new(d)), d),
                    _ => return Err("無法建立效果".into()),
                };
                slots.push((
                    proc,
                    Delay::new(if t.key.is_some() { offset } else { 0 }),
                    index,
                    offset,
                ));
                offset += lat;
                if offset > RATE * 5 {
                    return Err("延遲超過五秒".into());
                }
            }
            routes.push(pdc::Route {
                latency: offset as u32,
                output: if i == MAIN {
                    pdc::Output::Master
                } else {
                    pdc::Output::Keys
                },
                sends: next[i].iter().map(|&j| rank[j]).collect(),
                pad_outputs: vec![],
            });
            // 同一音源只做分割時，接縫維持逐樣本連續。跨接縫的長淡化也要保持。
            let mut sorted = t.clips.iter().collect::<Vec<_>>();
            sorted.sort_by_key(|c| c.at);
            let mut merged = Vec::<Clip>::new();
            for c in sorted {
                let a = pool.get(&c.file).ok_or("缺少音源")?;
                if c.len == 0
                    || c.src.saturating_add(c.len) > a.samples.len()
                    || c.at.saturating_add(c.len) > RATE * 86400
                {
                    return Err("片段超出音源範圍".into());
                }
                if let Some(prev) = merged.last_mut() {
                    if prev.end() == c.at
                        && prev.file == c.file
                        && prev.src + prev.len == c.src
                        && prev.fade_out == 0
                        && c.fade_in == 0
                        && prev.equal_power == c.equal_power
                        && prev.crossfade == c.crossfade
                    {
                        prev.len += c.len;
                        prev.fade_out = c.fade_out;
                        continue;
                    }
                }
                merged.push(c.clone());
            }
            let mut clips: Vec<Region> = Vec::new();
            for c in &merged {
                let protect = if t.frozen.is_some() { 0 } else { 96 };
                let exp = if c.equal_power { 0.5 } else { 1. };
                let mut shape = Shape {
                    fade_in: c.fade_in.max(protect).min(c.len) as u64,
                    fade_out: c.fade_out.max(protect).min(c.len) as u64,
                    fade_in_exp: exp,
                    fade_out_exp: exp,
                    ..Default::default()
                };
                if let Some(prev) = clips.last_mut() {
                    let end = (prev.start + prev.len) as usize;
                    if prev.start < c.at as u64 && end > c.at && end < c.end() {
                        let span = end - c.at;
                        let n = if c.crossfade == 0 {
                            span
                        } else {
                            c.crossfade.min(span)
                        };
                        let lead = (span - n) / 2;
                        shape.lead_silence = lead as u64;
                        prev.shape.tail_silence = (span - n - lead) as u64;
                        shape.fade_in = n as u64;
                        prev.shape.fade_out = n as u64;
                        prev.shape.fade_out_exp = exp;
                    }
                }
                clips.push(Region {
                    start: c.at as u64,
                    offset: c.src as u64,
                    len: c.len as u64,
                    gain: 1.,
                    data: pool[&c.file].clone(),
                    shape,
                })
            }
            lanes[i] = Some(Lane {
                quantizers,
                clips: Timeline(clips),
                inputs: vec![],
                local: Delay::new(0),
                slots,
                latency: offset,
                track: t.clone(),
                polarity: Ramp::new(1.),
                volume: Ramp::new(gain(t.db)),
                pan: Ramp::new(t.pan),
            });
        }
        let (_, comp, total) = pdc::compensate(&[], &routes, 0);
        let (arrival, _) = pdc::arrivals(&[], &routes);
        for (r, &i) in order.iter().enumerate() {
            let lane = lanes[i].as_mut().unwrap();
            lane.latency += arrival[r] as usize;
            for slot in &mut lane.slots {
                slot.3 += arrival[r] as usize
            }
            if lane.latency > RATE * 5 {
                return Err("延遲超過五秒".into());
            }
            lane.local = Delay::new(arrival[r] as usize);
            for &(from, pre, side, send) in &edges[i] {
                let idx = next[from].iter().position(|&j| j == i).unwrap();
                lane.inputs.push(Edge {
                    from,
                    pre,
                    side,
                    send,
                    g: Ramp::new(1.),
                    delay: Delay::new(comp[rank[from]].sends[idx] as usize),
                });
            }
        }
        let mut graph = Self {
            priming: (0,0),
            bpm: song.bpm,
            transport: Default::default(),
            order,
            lanes,
            pre: vec![[[0.; 2]; BLOCK]; n],
            post: vec![[[0.; 2]; BLOCK]; n],
            peaks: vec![0.; n],
            latency: total as usize,
            tap: MAIN,
            plugin_error: false,
        };
        graph.controls(song, true);
        Ok(graph)
    }

    // 只收相同拓撲的完整快照。側鏈來源可觸發效果，不往其他路徑洩漏乾聲。
    // 保留所有邊並持續餵延遲線，解除獨奏時不需重建或重新填充。
    pub(super) fn controls(&mut self, song: &Song, init: bool) {
        self.bpm = song.bpm;
        let mut direct = [false; 256];
        for (i, t) in song.tracks.iter().enumerate() {
            direct[i] = t.solo;
        }
        if !direct.contains(&true) {
            direct.fill(true);
        }
        let mut full = direct;
        for &i in &self.order {
            if self.lanes[i]
                .as_ref()
                .unwrap()
                .inputs
                .iter()
                .any(|e| !e.side && direct[e.from])
            {
                direct[i] = true;
            }
        }
        for &i in self.order.iter().rev() {
            for e in &self.lanes[i].as_ref().unwrap().inputs {
                if full[i] || (direct[i] && e.side) {
                    full[e.from] = true;
                }
            }
        }
        let set = |r: &mut Ramp, x| if init { *r = Ramp::new(x) } else { r.aim(x) };
        for &i in &self.order {
            let lane = self.lanes[i].as_mut().unwrap();
            let t = &song.tracks[i];
            let polarity = if !(direct[i] || full[i]) || t.mute {
                0.
            } else if t.invert {
                -1.
            } else {
                1.
            };
            set(&mut lane.polarity, polarity);
            set(&mut lane.volume, gain(t.db));
            set(&mut lane.pan, t.pan);
            for e in &mut lane.inputs {
                let g = if full[i] || direct[e.from] || e.side {
                    e.send.map_or(1., |k| gain(song.tracks[e.from].sends[k].db))
                } else {
                    0.
                };
                set(&mut e.g, g);
            }
            if init {
                continue;
            }
            for (proc, _, index, _) in &mut lane.slots {
                let slot = &t.fx[*index];
                match (proc, &slot.effect) {
                    (Proc::Vst(host, bypass), Effect::Vst(state)) => {
                        bypass.aim(slot.bypass);
                        lane.track.fx[*index].bypass = slot.bypass;
                        if let Effect::Vst(old) = &mut lane.track.fx[*index].effect {
                            for ((id, _, prev), (_, _, next)) in old.params.iter_mut().zip(&state.params) {
                                if *prev != *next {
                                    host.set_live(*id, *next);
                                    *prev = *next;
                                }
                            }
                        }
                    }
                    (Proc::Duck(depth), Effect::Duck(x)) => depth.aim(*x),
                    (Proc::Level(g), Effect::Gain(x)) => g.aim(gain(*x)),
                    (Proc::Level(g), Effect::Core(0, v)) => {
                        g.aim(gain(v.first().copied().unwrap_or(0.)))
                    }
                    (Proc::Gain(f), Effect::Core(_, v)) => {
                        if let Effect::Core(_, old) = &mut lane.track.fx[*index].effect {
                            for (id, (prev, &x)) in old.iter_mut().zip(v).enumerate() {
                                if *prev != x {
                                    *prev = x;
                                    // 內建核心在 DSP 內逐樣本平滑。
                                    f.set(id as u32, x);
                                }
                            }
                        }
                    }
                    _ => {}
                }
            }
        }
    }
    // 只在即時播放圖綁定。預熱、監聽、舊圖淡出和匯出都使用各自的處理器。
    pub fn loaded(&self) -> std::collections::BTreeSet<(usize,usize)> {
        let mut loaded = std::collections::BTreeSet::new();
        for (i,lane) in self.lanes.iter().enumerate() {
            if let Some(lane) = lane {
                for (proc,_,j,_) in &lane.slots {
                    if matches!(proc, Proc::Vst(..)) { loaded.insert((i,*j)); }
                }
            }
        }
        loaded
    }
    pub fn bind_editors(&mut self) -> Result<(), String> {
        for lane in self.lanes.iter_mut().flatten() {
            for (proc, _, index, _) in &mut lane.slots {
                let slot = &lane.track.fx[*index];
                if let Proc::Vst(host, _) = proc {
                    if slot.editor_id != 0
                    {
                        host.bind(slot.editor_id).map_err(|e| e.to_string())?;
                    }
                }
            }
        }
        Ok(())
    }
    pub fn attach_editors(&mut self, active: bool) {
        for lane in self.lanes.iter_mut().flatten() {
            for (proc, ..) in &mut lane.slots {
                if let Proc::Vst(host, _) = proc {
                    host.attach(active)
                }
            }
        }
    }
    pub fn stop(&mut self) {
        for lane in self.lanes.iter_mut().flatten() {
            for (proc, ..) in &mut lane.slots {
                if let Proc::Vst(host, _) = proc {
                    host.stop();
                    self.plugin_error |= host.failed;
                }
            }
        }
    }
    pub(super) fn rewind_begin(&mut self, at: usize) {
        for lane in self.lanes.iter_mut().flatten() {
            lane.local.reset();
            for q in lane.quantizers.values_mut() { q.residual = 0.; }
            for e in &mut lane.inputs {
                e.delay.reset();
            }
            for (proc, key, index, _) in &mut lane.slots {
                key.reset();
                match proc {
                    Proc::Gain(f) => {
                        if let Effect::Core(_, v) = &lane.track.fx[*index].effect {
                            for (i, &x) in v.iter().enumerate() {
                                f.set(i as u32, x);
                            }
                        }
                        f.reset();
                    }
                    Proc::Vst(host, bypass) => {
                        bypass.dry.reset();
                        bypass.wet = Ramp::new(bypass.wet.target);
                        let slot = &lane.track.fx[*index];
                        if let Effect::Vst(v) = &slot.effect {
                            for (id, _, x) in &v.params {
                                if slot.automation.contains_key(id) {
                                    host.set(*id, *x as f32);
                                }
                            }
                        }
                    }
                    Proc::Delay(d) => d.reset(),
                    _ => {}
                }
            }
        }
        self.begin_prime(at);
    }
    pub(super) fn rewind(&mut self, at: usize) {
        self.rewind_begin(at);
        while !self.prime_step() {}
    }
    pub fn render(&mut self, start: usize, out: &mut [Frame]) {
        self.process(start, out, &[])
    }
    pub fn process(&mut self, start: usize, out: &mut [Frame], live: &[Frame]) {
        let n = out.len();
        assert!(n <= BLOCK);
        for &i in &self.order {
            let lane = self.lanes[i].as_mut().unwrap();
            let t = &lane.track;
            let (mut dry, mut side) = ([[0.; 2]; BLOCK], [[0.; 2]; BLOCK]);
            if t.monitor && !live.is_empty() {
                let count = n.min(live.len());
                dry[..count].copy_from_slice(&live[..count])
            }
            lane.clips.mix(start as u64, &mut dry[..n]);
            for x in &mut dry[..n] {
                *x = lane.local.tick(*x)
            }
            for edge in &mut lane.inputs {
                let src = if edge.pre {
                    &self.pre[edge.from]
                } else {
                    &self.post[edge.from]
                };
                let dest = if edge.side { &mut side } else { &mut dry };
                for j in 0..n {
                    add(&mut dest[j], edge.delay.tick(src[j]), edge.g.next())
                }
            }
            for (proc, key_delay, index, prior) in &mut lane.slots {
                let slot = &t.fx[*index];
                match proc {
                    Proc::Level(level) => {
                        let curve = slot.automation.get(&0);
                        for (j, x) in dry[..n].iter_mut().enumerate() {
                            let base = level.next();
                            let at = (start + j).saturating_sub(*prior);
                            let scale = match curve {
                                Some(p) if p.first().is_some_and(|a| a.0 <= at) => {
                                    gain(value(p, at, 0.))
                                }
                                _ => base,
                            };
                            x[0] *= scale;
                            x[1] *= scale;
                        }
                    }
                    Proc::Delay(d) => {
                        for x in &mut dry[..n] {
                            *x = d.tick(*x)
                        }
                    }
                    Proc::Vst(_, _) | Proc::Gain(_) => {
                        let mut key = [[0.; 2]; BLOCK];
                        if t.key.is_some() {
                            for j in 0..n {
                                key[j] = key_delay.tick(side[j]);
                            }
                        }
                        let mut j = 0;
                        while j < n {
                            let at = (start + j).saturating_sub(*prior);
                            let (time, count) = if slot.automation.is_empty() {
                                (at, n - j)
                            } else if start + j < *prior {
                                (0, (n - j).min(*prior - start - j))
                            } else {
                                automation_span(slot, at, n - j)
                            };
                            let count = if lane.quantizers.range((*index, 0)..=(*index, u32::MAX)).next().is_some(){
                                count.min(RATE/4000)
                            }else{count};
                            for (&id, points) in &slot.automation {
                                if points.first().is_none_or(|p| p.0 > time) {
                                    continue;
                                }
                                let val = value(points, time, 0.);
                                match &mut *proc {
                                    Proc::Gain(f) if matches!(&slot.effect, Effect::Core(_,v) if (id as usize)<v.len()) => {
                                        f.set(id, val)
                                    }
                                    Proc::Vst(host, _) => {
                                        let v = val.clamp(0., 1.);
                                        let v = lane.quantizers.get_mut(&(*index,id)).map_or(v,|q| q.next(v,count));
                                        host.set(id,v)
                                    }
                                    _ => {}
                                }
                            }
                            let x = &mut dry[j..j + count];
                            let k = &key[j..j + count];
                            match &mut *proc {
                                Proc::Vst(host, bypass) => {
                                    // 與送進此插槽的訊號對齊。預滾可能為負，不能截成重複的 0。
                                    let position = (start + j) as i64 - *prior as i64;
                                    bypass.run(host, x, if t.key.is_some(){k}else{&[]}, self.transport.block(position, self.bpm));
                                    self.plugin_error |= host.failed;
                                }
                                Proc::Gain(f) => f.run(x, t.key.map(|_| k)),
                                _ => unreachable!(),
                            }
                            j += count;
                        }
                    }
                    Proc::Duck(depth) => {
                        for j in 0..n {
                            let [a, b] = key_delay.tick(side[j]);
                            let base = depth.next();
                            let amount = slot.automation.get(&0).map_or(base, |p| {
                                value(p, (start + j).saturating_sub(*prior), base)
                            });
                            let g = 1. - amount * a.abs().max(b.abs()).min(1.);
                            dry[j][0] *= g;
                            dry[j][1] *= g
                        }
                    }
                }
            }
            let mut peak = 0f32;

            for j in 0..n {
                let [l, r] = dry[j];
                let polarity = lane.polarity.next();
                let base = lane.volume.next();
                let pan = lane.pan.next();
                let x = [l * polarity, r * polarity];
                self.pre[i][j] = x;
                let g = if t
                    .curve
                    .first()
                    .is_none_or(|p| p.0 > (start + j).saturating_sub(lane.latency))
                {
                    base
                } else {
                    gain(value(
                        &t.curve,
                        (start + j).saturating_sub(lane.latency),
                        t.db,
                    ))
                };
                let y = [x[0] * g * (1. - pan.max(0.)), x[1] * g * (1. + pan.min(0.))];
                self.post[i][j] = y;
                peak = peak.max(y[0].abs()).max(y[1].abs())
            }
            self.peaks[i] = peak;
        }
        out.copy_from_slice(&self.post[self.tap][..n])
    }
    fn begin_prime(&mut self, at: usize) {
        self.latency = self.lanes[self.tap].as_ref().unwrap().latency;
        self.priming = (at, self.latency);
    }
    pub fn prime_step(&mut self) -> bool {
        let (pos, left) = self.priming;
        let n = left.min(BLOCK);
        if n != 0 {
            self.render(pos, &mut [[0.; 2]; BLOCK][..n]);
            self.priming = (pos+n, left-n);
        }
        n == left
    }
    pub fn prime(&mut self, at: usize) -> usize {
        self.begin_prime(at);
        while !self.prime_step() {}
        at + self.latency
    }
}
