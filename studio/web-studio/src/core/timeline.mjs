// SPDX-License-Identifier: AGPL-3.0-only
// 把一軌的片段照時間軸擺好，逐樣本精準。重疊的地方以後面的片段為準（像蓋上去一樣）。
// 剪過的邊（不是音檔原本的頭尾）加 2 ms 淡入淡出，避免剪在波形中間發出喀一聲。
import {hasActiveTune, renderClipTune} from './tune.mjs';
export const FADE_MS = 2;
export const fadeFrames = rate => Math.round(rate * FADE_MS / 1000);

// sources：{編號: Float32Array[]}，channels：輸出聲道數（單聲道音檔放進立體聲軌會兩邊一樣）。
// opts.skipTune：true 時跳過手動逐音修音（供原音對照試聽，不影響匯出）。
export function assemble(clips, sources, meta, frames, channels, rate, opts = null) {
  const out = Array.from({length: channels}, () => new Float32Array(frames));
  const fade = fadeFrames(rate);
  const skipTune = !!opts?.skipTune;
  for (const c of clips) {
    const src = sources[c.source];
    if (!src) throw new Error(`缺音檔 ${c.source}`);
    const total = meta[c.source].frames;
    const from = Math.max(0, c.at), to = Math.min(frames, c.at + c.length);
    if (to <= from) continue;
    const headCut = c.offset > 0, tailCut = c.offset + c.length < total;
    const fi = headCut ? Math.min(fade, c.length >> 1) : 0, fo = tailCut ? Math.min(fade, c.length >> 1) : 0;
    const tuned = !skipTune && hasActiveTune(c.tune) ? renderClipTune(src, c.tune, rate, c.offset, c.length) : null;
    for (let ch = 0; ch < channels; ++ch) {
      const y = out[ch];
      if (tuned) {
        const x = tuned[Math.min(ch, tuned.length - 1)];
        y.set(x.subarray(from - c.at, to - c.at), from);
      } else {
        const x = src[Math.min(ch, src.length - 1)];
        y.set(x.subarray(c.offset + from - c.at, c.offset + to - c.at), from);
      }
      for (let k = 0; k < fi; ++k) { const i = c.at + k; if (i >= from && i < to) y[i] *= (k + .5) / fi; }
      for (let k = 0; k < fo; ++k) { const i = c.at + c.length - 1 - k; if (i >= from && i < to) y[i] *= (k + .5) / fo; }
    }
  }
  return out;
}

export const beatFrames = (bpm, rate) => rate * 60 / bpm;
// 對齊拍點：靠近哪一拍就吸過去。關掉時原樣回傳。
export function snap(frame, bpm, rate, on) {
  if (!on) return Math.max(0, Math.round(frame));
  const b = beatFrames(bpm, rate);
  return Math.max(0, Math.round(Math.round(frame / b) * b));
}

// 波形快取：每 256 個樣本存一組最小值與最大值，畫圖時再依縮放合併。整段音檔只算一次。
export const PEAK_HOP = 256;
export function peaks(channels) {
  const n = channels[0].length, m = Math.ceil(n / PEAK_HOP), lo = new Float32Array(m), hi = new Float32Array(m);
  for (let k = 0; k < m; ++k) {
    let a = Infinity, b = -Infinity;
    const end = Math.min(n, (k + 1) * PEAK_HOP);
    for (const x of channels) for (let i = k * PEAK_HOP; i < end; ++i) { const v = x[i]; if (v < a) a = v; if (v > b) b = v; }
    lo[k] = a; hi[k] = b;
  }
  return {lo, hi};
}
