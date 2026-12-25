// SPDX-License-Identifier: AGPL-3.0-only
// 一軌套整條工具鏈。和 /try/ 用同一份 host.mjs、engine.mjs、tidy.mjs，處理結果逐樣本相同；
// 多做幾件事：
// - 每 512 個樣本記一次各工具的錶頭（給工具面板畫真的資料）
// - 做完把音量還原回原本大小
// - 「存檔點」：記住某一款工具「進去之前」的整段聲音。下次只改這款（或更後面的）時，前面沒改的工具不用重算，
//   從存檔點接著算，結果和從頭算逐樣本相同（每款工具本來就是從第 0 個樣本、全新狀態開始處理自己的輸入）。
// - 「先聽預覽」：只算播放頭附近一小段（前面多算一段暖機，讓壓縮、殘響的狀態接近），馬上送出去給人聽；
//   預覽只是近似，整段算完一定換成正式結果。
import {load, Tool} from '../../../web/host.mjs';
import {Loudness, CHUNK, BLOCK, inputGain} from '../../../web/app/engine.mjs';
import {tidy} from '../../../web/app/tidy.mjs';

// 各核心的錶頭數量（見 studio/core）：0 輸入 dB、1 輸出 dB、2 壓了多少 dB、3 LUFS、4 真峰值；
// eq 另有 8 段動態量，magnet 的 5 是唱到的音、6 是吸到的音、7 修了幾分、8 把握度。
export const METER_COUNT = {eq: 13, magnet: 9, space: 2, click: 3, room: 3};
export const meterCount = id => METER_COUNT[id] ?? 5;

export class Cancelled extends Error { constructor() { super('cancelled'); this.cancelled = true; } }
const breathe = () => new Promise(r => setTimeout(r));
// 每 40 ms 讓出一次就好（瀏覽器連續 setTimeout 會被拉長到 4 ms，每段都讓會多花好幾秒）；讓出時順便看要不要停。
let lastYield = 0;
async function maybeBreathe(stale) {
  const now = performance.now();
  if (now - lastYield < 40) return;
  lastYield = now;
  await breathe();
  if (stale()) throw new Cancelled();
}
const sameSlots = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function measureGain(audio, rate) {
  const m = new Loudness(rate, audio.length);
  for (let i = 0; i < audio[0].length; i += CHUNK) m.add(audio.map(x => x.subarray(i, i + CHUNK)));
  return m.value > -70 && m.peak >= 1e-4 ? inputGain(m.value) : 1;
}
async function openTools(modules, rate, channels, slots) {
  const tools = [];
  try {
    for (const {id, set} of slots) {
      const t = new Tool(await load(modules[id]), id);
      tools.push(t);
      t.set(set);
      t.prepare(rate, BLOCK, channels);
      Object.assign(t, {id, ms: 0});
    }
  } catch (e) { for (const t of tools) t.close(); throw e; }
  return tools;
}
// 預覽要多算多長的暖機：至少 2 秒、比剩下工具的延遲多半秒；有殘響時多算殘響長度（最多 6 秒）。
export function prerollFor(slots, latency, rate) {
  const space = slots.find(s => s.id === 'space');
  return Math.round(rate * Math.min(6, Math.max(2, latency / rate + .5, space ? space.set.decay * 1.2 + .3 : 0)));
}

// 一軌的渲染器（背景執行緒裡一軌一個；Node 測試也用它）。同一時間只跑一輪，新的一輪會讓舊的在下一段停下。
export class TrackRenderer {
  constructor(modules) { this.modules = modules; this.cp = null; this.latest = 0; this.lock = Promise.resolve(); }
  cancel(serial) { if (this.latest === serial) this.latest = -1; }
  forget() { this.cp = null; }
  get keeps() { return !!this.cp; }
  // job：{serial, rate, audio, slots, input（乾聲的身分，片段沒變就一樣）, keepAt（要存哪一款之前，-1 不存）,
  //       preview（{t0, t1} 時間軸樣本）, onPreview(patch), progress(v)}
  async render(job) {
    this.latest = job.serial;
    const prev = this.lock;
    let release;
    this.lock = new Promise(r => { release = r; });
    try {
      await prev;
      const stale = () => this.latest !== job.serial || !!job.stale?.();
      if (stale()) throw new Cancelled();
      return await this.run(job, stale);
    } finally { release(); }
  }
  async run({rate, audio, slots, input, keepAt = -1, preview = null, onPreview = () => {}, progress = () => {}}, stale) {
    for (const x of audio) tidy(x);
    const frames = audio[0].length, channels = audio.length, began = performance.now();
    if (!slots.length || !frames) return {audio, latency: 0, gain: 1, meters: {}, tools: [], ms: 0, start: 0};
    // 九款同時開著、逐段輪流處理（一段聲音留在快取裡讓九款處理完，比一款一款跑整段快約 30%）。
    // 每款核心的 16 MB 記憶體大多沒碰到，實測常駐記憶體幾乎不變。
    const tools = await openTools(this.modules, rate, channels, slots);
    try {
      const latency = tools.reduce((n, t) => n + t.latency, 0), total = frames + latency, blocks = Math.ceil(total / BLOCK);
      const before = []; // 每款工具前面累積的延遲
      tools.reduce((n, t, i) => (before[i] = n, n + t.latency), 0);
      // 存檔點能不能用：同一段乾聲、前面的工具一模一樣、總延遲一樣（緩衝長度才會一樣）。
      const cp = this.cp;
      const usable = cp && cp.input === input && cp.channels === channels && cp.latency === latency && cp.stage <= slots.length && sameSlots(cp.slots, slots.slice(0, cp.stage));
      const start = usable ? cp.stage : 0;
      const gain = usable ? cp.gain : measureGain(audio, rate);
      if (!usable) this.cp = null;

      // 1. 預覽：從存檔點（或乾聲）切出播放頭附近一段，用另一組全新的工具算。
      if (preview) {
        const pre = prerollFor(slots.slice(start), latency - before[start], rate);
        const t0 = Math.max(0, Math.min(frames, preview.t0)), t1 = Math.max(t0, Math.min(total - latency, preview.t1));
        const s0 = Math.max(0, t0 + latency - pre), s1 = Math.min(total, t1 + latency);
        if (s1 > s0 && t1 > t0) {
          const slice = Array.from({length: channels}, (_, c) => {
            if (usable) return cp.data[c].slice(s0, s1);
            const y = new Float32Array(s1 - s0);
            y.set(audio[c].subarray(s0, Math.min(frames, s1)));
            tidy(y, gain);
            return y;
          });
          const fresh = await openTools(this.modules, rate, channels, slots.slice(start));
          try { for (const t of fresh) for (let j = 0; j < slice[0].length; j += BLOCK) t.run(slice.map(y => y.subarray(j, Math.min(y.length, j + BLOCK)))); }
          finally { for (const t of fresh) t.close(); }
          if (stale()) throw new Cancelled();
          const from = t0 + latency - s0, back = 1 / gain;
          const data = slice.map(y => { const z = y.slice(from, from + (t1 - t0)); for (let i = 0; i < z.length; ++i) z[i] *= back; return z; });
          onPreview({at: t0, data, start});
          await breathe();
          if (stale()) throw new Cancelled();
        }
      }

      // 2. 整段：從存檔點接著算，或從乾聲開始。
      let work;
      if (usable && keepAt === start) work = cp.data.map(x => x.slice()); // 下次多半還是改這款，存檔點留著
      else if (usable) { work = cp.data; this.cp = null; }                  // 存檔點用掉，改存新的
      else { work = audio.map(x => { const y = new Float32Array(total); y.set(x); tidy(y, gain); return y; }); }
      audio.length = 0; // 乾聲已經複製進去，放掉
      let keep = null;
      const wantKeep = keepAt > start && keepAt < slots.length;
      const meters = {};
      for (let i = 0; i < tools.length; ++i) {
        const t = tools[i];
        if (i < start) { meters[t.id] = cp.meters[t.id]; continue; }
        const count = meterCount(t.id);
        meters[t.id] = {offset: before[i], count, hop: BLOCK, data: new Float32Array(blocks * count)};
      }
      for (let i = 0; i < total; i += CHUNK) {
        const end = Math.min(total, i + CHUNK);
        // 每款各自處理這一段再交給下一款，和 Chain.run 的順序相同；切成 512 一塊是為了每塊讀一次錶頭。
        for (let k = start; k < tools.length; ++k) {
          if (wantKeep && k === keepAt) { keep ??= Array.from({length: channels}, () => new Float32Array(total)); for (let c = 0; c < channels; ++c) keep[c].set(work[c].subarray(i, end), i); }
          const t = tools[k], st = performance.now(), m = meters[t.id];
          for (let j = i; j < end; j += BLOCK) {
            t.run(work.map(y => y.subarray(j, Math.min(end, j + BLOCK))));
            const b = j / BLOCK;
            for (let q = 0; q < m.count; ++q) m.data[b * m.count + q] = t.call('meter', t.handle, q);
          }
          t.ms += performance.now() - st;
        }
        progress(end / total);
        await maybeBreathe(stale);
      }
      if (stale()) throw new Cancelled();
      if (keep) this.cp = {input, channels, latency, gain, stage: keepAt, slots: slots.slice(0, keepAt), data: keep,
        meters: Object.fromEntries(tools.slice(0, keepAt).map(t => [t.id, meters[t.id]]))};
      // 剪掉工具延遲（用同一塊記憶體，不另外複製），再除回進來時的增益。
      const back = 1 / gain, out = work.map(y => { const z = y.subarray(latency); for (let i = 0; i < z.length; ++i) z[i] *= back; return z; });
      return {audio: out, latency, gain, meters, start, kept: this.cp?.stage ?? -1,
        tools: tools.map(t => ({id: t.id, ms: t.ms, latency: t.latency})), ms: performance.now() - began};
    } finally {
      for (const t of tools) t.close();
    }
  }
}

// 舊的單次呼叫介面（測試與簡單用途）：不存檔、不預覽。
export async function renderChain({modules, rate, audio, slots, stale = () => false, progress = () => {}}) {
  const r = new TrackRenderer(modules);
  return r.run({rate, audio, slots, input: null, progress}, stale);
}
