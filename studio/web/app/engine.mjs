// SPDX-License-Identifier: AGPL-3.0-only
// 工具串成一條鏈。瀏覽器的背景執行緒和雲端測試共用這一份。
import {load, Tool} from '../host.mjs';

export const BLOCK = 512, CHUNK = BLOCK * 96, TARGET = -20, LIMIT = 30;

// 開著的工具依序串起來。每款是自己的 WASM 模組，用到才載入，彼此不共用記憶體。
export class Chain {
  // modules：{工具: 位元組或已編譯的 WebAssembly.Module}；slots：[{id, set}]，順序就是處理順序。
  static async open(modules, rate, channels, slots) {
    const chain = new Chain();
    chain.channels = channels;
    chain.tools = [];
    for (const {id, set} of slots) {
      const tool = new Tool(await load(modules[id]), id);
      tool.set(set);
      tool.prepare(rate, BLOCK, channels);
      Object.assign(tool, {id, ms: 0});
      chain.tools.push(tool);
    }
    chain.latency = chain.tools.reduce((n, t) => n + t.latency, 0);
    return chain;
  }
  // 就地處理，長度可以不是 512 的倍數，但只有最後一段能這樣。
  // 每款各自處理整段再交給下一款，和逐區塊輪流處理的結果一樣，因為每款只看得到自己的輸入。
  run(audio) {
    for (const t of this.tools) {
      const start = performance.now();
      t.run(audio);
      t.ms += performance.now() - start;
    }
  }
  close() { for (const t of this.tools) t.close(); this.tools = []; }
}

// ITU-R BS.1770 整體響度：K 加權、400 ms 視窗、兩段門檻。
export class Loudness {
  constructor(rate, channels) {
    const section = (f, q, high) => {
      const k = Math.tan(Math.PI * f / rate), a = 1 + k / q + k * k;
      const tail = [2 * (k * k - 1) / a, (1 - k / q + k * k) / a];
      if (!high) return [1, -2, 1, ...tail];
      const h = 10 ** (3.999843853973347 / 20), b = h ** .4996667741545416;
      return [(h + b * k / q + k * k) / a, 2 * (k * k - h) / a, (h - b * k / q + k * k) / a, ...tail];
    };
    this.shelf = section(1681.974450955533, .7071752369554196, true);
    this.high = section(38.13547087602444, .5003270373238773, false);
    this.state = Array.from({length: channels}, () => new Float64Array(4));
    this.hop = Math.round(rate / 10);
    this.sum = 0; this.count = 0; this.hops = []; this.peak = 0;
  }
  add(audio) {
    const [b0, b1, b2, a1, a2] = this.shelf, [c0, c1, c2, d1, d2] = this.high, n = audio[0].length;
    for (let i = 0; i < n;) {
      const end = Math.min(n, i + this.hop - this.count);
      audio.forEach((x, c) => {
        const z = this.state[c];
        let [p, q, r, s] = z, sum = 0, peak = this.peak;
        for (let j = i; j < end; ++j) {
          const v = x[j], y = b0 * v + p;
          p = b1 * v - a1 * y + q; q = b2 * v - a2 * y;
          const w = c0 * y + r;
          r = c1 * y - d1 * w + s; s = c2 * y - d2 * w;
          sum += w * w;
          if (v > peak) peak = v; else if (-v > peak) peak = -v;
        }
        z[0] = p; z[1] = q; z[2] = r; z[3] = s;
        this.sum += sum; this.peak = peak;
      });
      this.count += end - i; i = end;
      if (this.count === this.hop) { this.hops.push(this.sum / this.hop); this.sum = this.count = 0; }
    }
  }
  // 不到 0.4 秒的檔案改用整段平均。
  get value() {
    const h = this.hops, db = p => -.691 + 10 * Math.log10(p), mean = v => v.reduce((a, b) => a + b, 0) / v.length;
    let blocks = [];
    for (let i = 3; i < h.length; ++i) blocks.push((h[i] + h[i - 1] + h[i - 2] + h[i - 3]) / 4);
    if (!blocks.length) blocks = [(h.reduce((a, b) => a + b, 0) * this.hop + this.sum) / Math.max(1, h.length * this.hop + this.count)];
    blocks = blocks.filter(p => db(p) > -70);
    if (!blocks.length) return -Infinity;
    const gate = db(mean(blocks)) - 10;
    return db(mean(blocks.filter(p => db(p) > gate)));
  }
}

// 太小聲或太大聲的錄音先拉到工具習慣的音量，最多調 30 dB。
export const inputGain = lufs => 10 ** (Math.max(-30, Math.min(30, TARGET - lufs)) / 20);

// 前後兩邊的播放音量：同樣大聲，而且兩邊都不會破音。
export function match(before, after) {
  const room = m => m.value - 1 - 20 * Math.log10(Math.max(m.peak, 1e-6));
  const goal = Math.min(-16, room(before), room(after));
  return [before, after].map(m => 10 ** ((goal - m.value) / 20));
}
