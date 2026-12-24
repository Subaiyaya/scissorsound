// SPDX-License-Identifier: AGPL-3.0-only
// 五款工具串成一條鏈。瀏覽器的背景執行緒和雲端測試共用這一份。
import {load, Tool} from '../host.mjs';

export const BLOCK = 512, CHUNK = BLOCK * 96, TARGET = -20;
export const ORDER = ['ride', 'eq', 'ess', 'glue', 'push'];

const clean = {on1: 1, type1: 3, freq1: 80, q1: .7};
// 每個情境五款都會出場，只是輕重不同。數字是對 -20 LUFS 的人聲調的。
export const SCENES = {
  auto: {
    ride: {target: -20, range: 7, speed: 220},
    eq: {...clean, on3: 1, freq3: 300, gain3: -3, q3: .9, on6: 1, freq6: 3600, gain6: 3.5, q6: .8, range6: -3, threshold6: -24, on8: 1, type8: 2, freq8: 9000, gain8: 3, q8: .7},
    ess: {amount: 7, sense: 50},
    glue: {amount: 45, ratio: 3, attack: 12, release: 120},
    push: {drive: 1, ceiling: -1, release: 120}
  },
  muffled: {
    ride: {target: -20, range: 4, speed: 300},
    eq: {...clean, freq1: 100, on3: 1, freq3: 280, gain3: -5, q3: .8, on5: 1, freq5: 2200, gain5: 2, q5: .7, on6: 1, freq6: 4500, gain6: 4, q6: .7, on8: 1, type8: 2, freq8: 8000, gain8: 6, q8: .7},
    ess: {amount: 10, sense: 60},
    glue: {amount: 35, ratio: 2.5, attack: 15, release: 120},
    push: {drive: 1, ceiling: -1, release: 120}
  },
  uneven: {
    ride: {target: -19, range: 11, speed: 150, floor: -50},
    eq: {...clean, on3: 1, freq3: 300, gain3: -1.5, q3: .9},
    ess: {amount: 6, sense: 45},
    glue: {amount: 65, ratio: 4, attack: 8, release: 110},
    push: {drive: 1, ceiling: -1, release: 100}
  },
  hissy: {
    ride: {target: -20, range: 4, speed: 300},
    eq: {...clean, on7: 1, freq7: 7000, gain7: -1.5, q7: 1.2, range7: -5, threshold7: -42},
    ess: {amount: 15, sense: 80, release: 40},
    glue: {amount: 30, ratio: 2.5, attack: 15, release: 130},
    push: {drive: 0, ceiling: -1, release: 120}
  },
  thin: {
    ride: {target: -20, range: 5, speed: 260},
    eq: {...clean, freq1: 70, on2: 1, type2: 1, freq2: 220, gain2: 4, q2: .7, on5: 1, freq5: 900, gain5: 1.5, q5: .7, on6: 1, freq6: 3500, gain6: -1.5, q6: .9},
    ess: {amount: 6, sense: 50},
    glue: {amount: 75, ratio: 3.5, attack: 20, release: 160},
    push: {drive: 2, ceiling: -1, release: 140}
  }
};

export class Chain {
  static async open(bytes, rate, channels, scene) {
    if (!SCENES[scene]) throw new Error('scene');
    const wasm = await load(bytes), chain = new Chain();
    chain.wasm = wasm;
    chain.channels = channels;
    chain.tools = ORDER.map(id => {
      const tool = new Tool(wasm, id);
      tool.set(SCENES[scene][id]);
      tool.prepare(rate, BLOCK, channels);
      return tool;
    });
    chain.latency = chain.tools.reduce((n, t) => n + t.latency, 0);
    return chain;
  }
  // 就地處理，長度可以不是 512 的倍數，但只有最後一段能這樣。
  run(audio) {
    const {wasm, tools, channels} = this, {list} = tools[0], frames = audio[0].length;
    const at = c => list + 8 + c * BLOCK * 4;
    new Uint32Array(wasm.memory.buffer, list, 2).set([at(0), at(1)].slice(0, channels));
    for (let i = 0; i < frames; i += BLOCK) {
      const n = Math.min(BLOCK, frames - i), heap = new Float32Array(wasm.memory.buffer);
      for (let c = 0; c < channels; ++c) heap.set(audio[c].subarray(i, i + n), at(c) / 4);
      for (const t of tools) t.call('process', t.handle, list, n);
      for (let c = 0; c < channels; ++c) audio[c].set(heap.subarray(at(c) / 4, at(c) / 4 + n), i);
    }
  }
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
