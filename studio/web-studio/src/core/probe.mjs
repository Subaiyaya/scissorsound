// SPDX-License-Identifier: AGPL-3.0-only
// 用真的 Tone Barber 核心量頻率響應：送一個很小的脈衝（-60 dB，動態段不會被觸發），算各頻率的增益。
// 畫面上的 EQ 曲線就是這樣量出來的，不是另外估的公式。
import {load, Tool} from '../../../web/host.mjs';

export class EqProbe {
  static async open(module, rate = 48000) {
    const p = new EqProbe();
    p.tool = new Tool(await load(module), 'eq');
    p.tool.prepare(rate, 512, 1);
    p.rate = rate; p.n = 8192;
    return p;
  }
  // 回傳 [{f, db}]，f 從 20 Hz 到 20 kHz 對數間隔。
  measure(values, points = 160) {
    const {tool, n, rate} = this, level = 1e-3;
    tool.set(values);
    tool.call('reset', tool.handle);
    const x = new Float32Array(n);
    x[0] = level;
    tool.run([x]);
    const out = [];
    for (let k = 0; k < points; ++k) {
      const f = 20 * 1000 ** (k / (points - 1)), w = 2 * Math.PI * f / rate;
      let re = 0, im = 0;
      for (let i = 0; i < n; ++i) { re += x[i] * Math.cos(w * i); im -= x[i] * Math.sin(w * i); }
      out.push({f, db: 20 * Math.log10(Math.max(1e-9, Math.hypot(re, im) / level))});
    }
    return out;
  }
  close() { this.tool.close(); }
}
