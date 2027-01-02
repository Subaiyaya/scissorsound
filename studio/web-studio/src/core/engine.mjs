// SPDX-License-Identifier: AGPL-3.0-only
// 多軌引擎：照專案把每軌的片段擺好、交給 renderer 套工具鏈、快取結果，再交給混音器。
// 改哪軌只重剪哪軌；同一軌有新設定進來，舊的那輪立刻作廢。不碰瀏覽器，Node 測試和桌機版都能直接用。
import {projectFrames} from './project.mjs';
import {assemble} from './timeline.mjs';
import {Mixer} from './mix.mjs';
import {hasActiveTune, tuneKey} from './tune.mjs';

// 每軌只留目前這份成品（4 分鐘立體聲一份約 92 MB）。復原時重算，但有存檔點與預覽，播放頭附近馬上聽得到。
const KEEP_FOCUS = 1, KEEP_OTHER = 1;

// 工具開著的話，片段結束後還要留一點尾巴（殘響、釋放）。
export function tail(t, rate) {
  const space = t.chain.find(s => s.id === 'space' && s.on);
  if (t.bypassAll || !t.chain.some(s => s.on)) return 0;
  return Math.round(rate * (space ? space.values.decay * 1.5 + space.values.predelay / 1000 + .5 : .5));
}
export const activeSlots = t => t.bypassAll ? [] : t.chain.filter(s => s.on).map(({id, values}) => ({id, set: {...values}}));
export function trackChannels(t, meta) {
  const n = Math.max(1, ...t.clips.map(c => meta[c.source]?.channels ?? 1));
  return t.kind === 'backing' || n === 2 || activeSlots(t).some(s => s.id === 'space') ? 2 : 1;
}
// 乾聲的身分：片段、手動修音與聲道沒變，乾聲就一樣（存檔點靠它判斷能不能接著用）。
const clipSig = c => { const tk = tuneKey(c.tune); return tk ? [c.source, c.at, c.offset, c.length, tk] : [c.source, c.at, c.offset, c.length]; };
export function inputKey(t, p) {
  const end = Math.max(0, ...t.clips.map(c => c.at + c.length));
  return JSON.stringify({clips: t.clips.map(clipSig), channels: trackChannels(t, p.sources), frames: end ? end + tail(t, p.rate) : 0});
}
// 新舊兩條鏈第一個不一樣的位置（改了哪一款）；完全一樣回傳 -1。
export function firstChange(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); ++i) if (JSON.stringify(a[i]) !== JSON.stringify(b[i])) return i;
  return -1;
}
export function trackKey(t, p) {
  const end = Math.max(0, ...t.clips.map(c => c.at + c.length));
  return JSON.stringify({clips: t.clips.map(clipSig), slots: activeSlots(t),
    channels: trackChannels(t, p.sources), frames: end ? end + tail(t, p.rate) : 0, rate: p.rate});
}

export class Engine {
  // renderer.render({track, key, rate, audio, slots, stale, progress}) → {audio, meters, latency, ...}，被取消時丟出 {cancelled: true}
  // sink：收混音器用的整軌聲音（瀏覽器是 AudioWorklet，測試是 Mixer 本身）
  // parallel：同時最多算幾軌（記憶體少的電腦設 1）。focus：{track, from, to} 正在編輯的軌與播放頭附近的範圍，
  // 這軌優先排、改了先算這段預覽。
  constructor({rate, renderer, sink, onState = () => {}, parallel = 2}) {
    Object.assign(this, {rate, renderer, sink, onState, parallel});
    this.active = 0; this.waiting = []; this.focus = null;
    this.sources = new Map(); // 音檔編號 → Float32Array[]
    this.cache = new Map();   // 音軌 → [{key, result}]
    this.jobs = new Map();    // 音軌 → {key, serial, progress, promise}
    this.current = new Map(); // 音軌 → 目前送進混音器的 key
    this.serial = 0;
  }
  addSource(id, channels) { this.sources.set(id, channels); }
  // 沒被專案和復原紀錄用到的音檔才丟，keep 由呼叫端給（目前專案＋復原＋重做）。
  dropUnused(keep) { for (const id of [...this.sources.keys()]) if (!keep.has(id)) this.sources.delete(id); }
  status(id) {
    const j = this.jobs.get(id);
    return j ? {busy: true, progress: j.progress, preview: !!j.previewed, queued: !j.started} : {busy: false};
  }
  get busy() { return this.jobs.size > 0; }
  // 排隊：同時只算 parallel 軌，正在編輯的那軌插隊。
  acquire(id) {
    if (this.active < this.parallel) { ++this.active; return Promise.resolve(); }
    return new Promise(r => this.waiting.push({id, r}));
  }
  release() {
    if (!this.waiting.length) { --this.active; return; }
    let i = this.waiting.findIndex(w => w.id === this.focus?.track);
    if (i < 0) i = 0;
    this.waiting.splice(i, 1)[0].r();
  }
  setFocus(focus) {
    const old = this.focus?.track;
    this.focus = focus;
    if (old && old !== focus?.track) this.renderer.forget?.(old); // 換軌編輯：放掉舊軌的存檔點
  }
  // 專案改了就呼叫。回傳 Promise，所有軌都算好（或被更新的設定取代）時完成。
  sync(p) {
    const waits = [];
    const live = new Set(p.tracks.map(t => t.id));
    for (const id of [...this.current.keys()]) if (!live.has(id)) { this.current.delete(id); this.cache.delete(id); this.jobs.delete(id); this.sink.remove(id); this.renderer.forget?.(id); }
    for (const t of p.tracks) waits.push(this.syncTrack(t, p));
    return Promise.all(waits);
  }
  syncTrack(t, p) {
    const key = trackKey(t, p);
    if (this.current.get(t.id) === key && !this.jobs.has(t.id)) return Promise.resolve();
    // sink.owns：成品交給混音器保管（瀏覽器裡省一份記憶體），這裡只留錶頭與長度；混音器還留著這版才算命中。
    const hit = this.cache.get(t.id)?.find(e => e.key === key && (!this.sink.owns || this.sink.has(t.id, key)));
    if (hit) {
      this.jobs.delete(t.id);
      this.show(t.id, key, hit.result);
      return Promise.resolve();
    }
    const running = this.jobs.get(t.id);
    if (running?.key === key) return running.promise;
    const serial = ++this.serial, job = {key, serial, progress: 0};
    this.jobs.set(t.id, job);
    this.onState(t.id, this.status(t.id));
    const stale = () => this.jobs.get(t.id) !== job;
    const oldKey = this.current.get(t.id), slots = activeSlots(t), input = inputKey(t, p);
    const focused = this.focus?.track === t.id;
    // 改的是哪一款：存它「進去之前」的聲音，下次再改這款就不用重算前面的工具。
    const old = oldKey ? JSON.parse(oldKey) : null;
    const keepAt = focused && old && inputKey(t, p) === JSON.stringify({clips: old.clips, channels: old.channels, frames: old.frames}) ? firstChange(old.slots, slots) : -1;
    job.promise = (async () => {
      await this.acquire(t.id);
      try {
        if (stale()) return;
        job.started = true;
        this.onState(t.id, this.status(t.id));
        const frames = JSON.parse(key).frames, channels = trackChannels(t, p.sources);
        // 沒開工具、只有一段從頭到尾沒剪過也沒手動修音的音檔（常見的伴奏）：直接用音檔本身，不另外複製一份。
        const c0 = t.clips[0], src = c0 && this.sources.get(c0.source);
        const whole = !this.sink.owns && !slots.length && t.clips.length === 1 && !hasActiveTune(c0.tune) && c0.at === 0 && c0.offset === 0 && src && c0.length === src[0].length && frames === c0.length && src.length === channels;
        const audio = whole ? [...src] : assemble(t.clips, Object.fromEntries(t.clips.map(c => [c.source, this.sources.get(c.source)])), p.sources, frames, channels, p.rate);
        const f = this.focus;
        const preview = focused && oldKey && f && f.to > f.from ? {t0: f.from, t1: f.to} : null;
        const result = await this.renderer.render({track: t.id, key, rate: p.rate, audio, slots, input, keepAt, preview, stale,
          // 預覽：只有播放頭附近是新的，其他地方還是上一版。畫面一定標示「預覽」。
          onPreview: patch => { if (stale()) return; job.previewed = true; this.sink.setPatch?.(t.id, patch); this.onState(t.id, this.status(t.id)); },
          progress: v => { job.progress = v; this.onState(t.id, this.status(t.id)); }});
        if (stale()) return;
        const keep = focused ? KEEP_FOCUS : KEEP_OTHER;
        result.frames = result.audio[0].length; result.channels = result.audio.length;
        const list = (this.cache.get(t.id) ?? []).filter(e => e.key !== key);
        list.unshift({key, result});
        this.cache.set(t.id, list.slice(0, keep));
        this.jobs.delete(t.id);
        this.show(t.id, key, result, keep);
      } catch (e) {
        if (!e?.cancelled) { if (this.jobs.get(t.id) === job) this.jobs.delete(t.id); this.onState(t.id, {busy: false, error: String(e?.message ?? e)}); throw e; }
      } finally { this.release(); }
    })();
    return job.promise;
  }
  show(id, key, result, keep = 1) {
    this.current.set(id, key);
    if (this.sink.owns) {
      // 第一次交出去時把聲音整個搬給混音器（不複製），之後這裡只留長度；已經在混音器的版本只要切換。
      if (result.audio) { this.sink.setAudio(id, result.audio, {key, keep}); result.audio = null; }
      else this.sink.show(id, key);
    } else this.sink.setAudio(id, result.audio, result);
    this.onState(id, this.status(id));
  }
  result(id) {
    const key = this.current.get(id);
    return this.cache.get(id)?.find(e => e.key === key)?.result;
  }
  // 等每軌都算到最新，再用同一個混音器一段一段混完整首。
  exportFrames(p) { return Math.max(projectFrames(p), ...p.tracks.map(t => this.result(t.id)?.frames ?? 0)); }
  // onChunk(L, R, at)：給了就一段一段交出去、不留整首（省記憶體，直接寫成 WAV）；沒給就回傳整首 L、R。
  async exportMix(p, {chunk = 65536, progress = () => {}, stale = () => false, onChunk = null} = {}) {
    for (;;) { await this.sync(p); if (p.tracks.every(t => this.current.get(t.id) === trackKey(t, p))) break; }
    const frames = this.exportFrames(p);
    // 成品在混音器那邊：請它用同一個 Mixer 一段一段混好送回來（數字和這裡混完全一樣）。
    if (this.sink.owns) {
      const r = await this.sink.exportMix({tracks: p.tracks, limiter: p.limiter, frames, chunk, progress, stale, onChunk});
      return r && {...r, frames};
    }
    const mixer = new Mixer(p.rate);
    for (const t of p.tracks) { const r = this.result(t.id); if (r) mixer.setAudio(t.id, r.audio); }
    mixer.setParams(p.tracks, p.limiter);
    const L = new Float32Array(onChunk ? chunk : frames), R = new Float32Array(onChunk ? chunk : frames);
    for (let i = 0; i < frames; i += chunk) {
      const n = Math.min(chunk, frames - i), o = onChunk ? 0 : i;
      mixer.process(L.subarray(o, o + n), R.subarray(o, o + n), i, n);
      onChunk?.(L.subarray(0, n), R.subarray(0, n), i);
      progress((i + n) / frames);
      if (stale()) return null;
      await new Promise(r => setTimeout(r));
    }
    return {L: onChunk ? null : L, R: onChunk ? null : R, frames, limiter: {acted: mixer.acted, maxReductionDb: mixer.maxReduction ? 20 * Math.log10(1 - mixer.maxReduction) : 0, overs: mixer.overs}};
  }
}
