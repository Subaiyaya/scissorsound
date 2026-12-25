// SPDX-License-Identifier: AGPL-3.0-only
// 播放用的 AudioWorklet：每 128 個樣本呼叫一次和匯出同一份 Mixer，另外只在監聽時加節拍器和量測用的聲音。
// 聲卡時鐘 currentFrame 和錄音那邊共用，錄音擺位置就靠它。
import {Mixer, metronome} from '../core/mix.mjs';

class MixerProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.mixer = new Mixer(sampleRate);
    this.playing = false;
    this.metro = {on: false, bpm: 120, perBar: 4, level: .25};
    this.hold = {}; this.peakL = 0; this.peakR = 0; this.since = 0;
    this.versions = new Map(); // 音軌 → [{key, data}]：成品由這裡保管（主畫面不留第二份）
    this.port.onmessage = ({data: m}) => this.handle(m);
    // 也可以在建立時就帶一串訊息（離線算圖時用，保證第一格之前就到）。
    for (const m of options?.processorOptions?.init ?? []) this.handle(m);
  }
  handle(m) {
    if (m.type === 'audio') {
      if (m.key !== undefined) { const list = (this.versions.get(m.id) ?? []).filter(v => v.key !== m.key); list.unshift({key: m.key, data: m.data}); this.versions.set(m.id, list.slice(0, m.keep ?? 1)); }
      this.mixer.setAudio(m.id, m.data);
    }
    else if (m.type === 'show') { const v = this.versions.get(m.id)?.find(x => x.key === m.key); if (v) this.mixer.setAudio(m.id, v.data); }
    else if (m.type === 'remove') { this.mixer.remove(m.id); this.versions.delete(m.id); }
    else if (m.type === 'get') {
      // 測試或除錯用：拿目前這版的複本
      const d = this.mixer.tracks.get(m.id)?.data;
      this.port.postMessage({type: 'got', serial: m.serial, data: d ? d.map(x => x.slice()) : null});
    }
    else if (m.type === 'export') {
      // 匯出：另一個 Mixer、同樣的聲音與參數，從頭一段一段混（每次只混一段，聲卡執行緒不會被卡住太久）。
      if (m.from === 0) { this.ex = new Mixer(sampleRate); for (const [id, t] of this.mixer.tracks) if (t.data) this.ex.setAudio(id, t.data); this.ex.setParams(m.tracks, m.limiter); }
      const L = new Float32Array(m.n), R = new Float32Array(m.n);
      this.ex.process(L, R, m.from, m.n);
      const ex = this.ex;
      this.port.postMessage({type: 'export-chunk', serial: m.serial, from: m.from, L, R, limiter: {acted: ex.acted, maxReductionDb: ex.maxReduction ? 20 * Math.log10(1 - ex.maxReduction) : 0, overs: ex.overs}}, [L.buffer, R.buffer]);
      if (m.last) this.ex = null;
    }
    else if (m.type === 'patch') this.mixer.setPatch(m.id, m.patch);
    else if (m.type === 'params') { this.mixer.setParams(m.tracks, m.limiter); if (m.metro) this.metro = m.metro; }
    else if (m.type === 'play') { this.pending = m; }
    else if (m.type === 'stop') { this.playing = false; this.pending = null; this.port.postMessage({type: 'stopped', pos: this.pos ?? 0}); }
    else if (m.type === 'probe') { this.probe = {data: m.data, at: null}; }
  }
  process(inputs, outputs) {
    const out = outputs[0], L = out[0], R = out[1] ?? out[0], n = L.length;
    if (this.pending) {
      // 下一個樣本就是時間軸 start；回報對應的聲卡時鐘，錄音那邊用同一個數字。
      const m = this.pending;
      this.pending = null;
      Object.assign(this, {playing: true, start: m.start, ctx0: currentFrame, end: m.end ?? Infinity, metroFrom: m.metroFrom ?? -Infinity, metroTo: m.metroTo ?? Infinity});
      this.mixer.reset();
      this.port.postMessage({type: 'started', ctx0: currentFrame, start: m.start, id: m.id});
    }
    if (this.playing) {
      const pos = this.start + (currentFrame - this.ctx0);
      this.pos = pos;
      this.mixer.process(L, R, pos, n);
      if (this.metro.on && pos + n > this.metroFrom && pos < this.metroTo) metronome(L, R, pos, n, this.metro.bpm, sampleRate, this.metro.perBar, this.metro.level);
      for (const [id, t] of this.mixer.tracks) this.hold[id] = Math.max(this.hold[id] ?? 0, t.peak);
      this.peakL = Math.max(this.peakL, this.mixer.peakL); this.peakR = Math.max(this.peakR, this.mixer.peakR);
      if (pos + n >= this.end) { this.playing = false; this.port.postMessage({type: 'ended', pos: this.end}); }
    } else {
      L.fill(0); if (R !== L) R.fill(0);
    }
    if (this.probe) {
      const p = this.probe;
      if (p.at === null) { p.at = currentFrame; this.port.postMessage({type: 'probe-start', ctx0: currentFrame}); }
      const k = currentFrame - p.at;
      for (let i = 0; i < n && k + i < p.data.length; ++i) { L[i] += p.data[k + i]; if (R !== L) R[i] += p.data[k + i]; }
      if (k + n >= p.data.length) { this.probe = null; this.port.postMessage({type: 'probe-end'}); }
    }
    if ((this.since += n) >= 2048) {
      this.since = 0;
      this.port.postMessage({type: 'meter', pos: this.playing ? this.pos : null, tracks: this.hold, L: this.peakL, R: this.peakR, acted: this.mixer.acted, overs: this.mixer.overs});
      this.hold = {}; this.peakL = this.peakR = 0;
    }
    return true;
  }
}
registerProcessor('ss-mixer', MixerProcessor);
