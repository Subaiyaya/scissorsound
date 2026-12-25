// SPDX-License-Identifier: AGPL-3.0-only
// 錄音用的 AudioWorklet（取代 /try/ 用的 ScriptProcessorNode）。把麥克風的聲音連同聲卡時鐘一起送回主畫面。
// 沒收到聲音的那幾格補靜音，時間才不會斷掉。
class RecorderProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.on = false; this.buf = []; this.size = 0; this.first = 0; this.peak = 0; this.since = 0;
    this.port.onmessage = ({data: m}) => {
      if (m.type === 'start') { this.on = true; this.first = null; this.buf = []; this.size = 0; }
      else if (m.type === 'stop') { this.flush(); this.on = false; this.port.postMessage({type: 'stopped'}); }
    };
  }
  flush() {
    if (!this.size) return;
    const data = new Float32Array(this.size);
    let o = 0;
    for (const b of this.buf) { data.set(b, o); o += b.length; }
    this.port.postMessage({type: 'chunk', first: this.chunkAt, data}, [data.buffer]);
    this.buf = []; this.size = 0;
  }
  process(inputs) {
    const ins = inputs[0], n = ins?.[0]?.length ?? 128;
    const x = new Float32Array(n);
    if (ins?.length) for (const c of ins) for (let i = 0; i < n; ++i) x[i] += c[i] / ins.length;
    for (let i = 0; i < n; ++i) { const a = x[i] < 0 ? -x[i] : x[i]; if (a > this.peak) this.peak = a; }
    if (this.on) {
      if (this.first === null) { this.first = currentFrame; this.port.postMessage({type: 'first', first: currentFrame}); }
      if (!this.size) this.chunkAt = currentFrame;
      this.buf.push(x); this.size += n;
      if (this.size >= 16384) this.flush();
    }
    if ((this.since += n) >= 2048) { this.since = 0; this.port.postMessage({type: 'level', peak: this.peak}); this.peak = 0; }
    return true;
  }
}
registerProcessor('ss-recorder', RecorderProcessor);
