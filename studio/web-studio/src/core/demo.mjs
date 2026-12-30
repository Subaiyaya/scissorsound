// SPDX-License-Identifier: AGPL-3.0-only
// 手機版「聽示範」的伴奏：程式當場算出來的簡單編曲（電鋼琴、低音、輕輕的節奏），沒有取樣、不佔檔案大小。
// 示範歌聲是清唱的《Row, Row, Row Your Boat》（公有領域旋律），唱得比 440 Hz 高約 28 音分，
// 拍點也照歌手實際唱的位置排（BEATS 是量出來的），兩邊才會準、才會齊。
const BEATS = [.21, .91, 1.6, 2.3, 3.02, 3.78, 4.55, 5.32, 6.08, 6.84, 7.54, 8.23, 9.0, 9.68, 10.38, 11.12, 11.9];
const TUNE = .28;
const Cmaj = [60, 64, 67], Am = [57, 60, 64], F = [57, 60, 65], Em = [59, 64, 67], G = [59, 62, 67], G7 = [59, 65, 67];
const CHORDS = [[48, Cmaj], [45, Am], [41, F], [48, Cmaj], [45, Am], [41, F], [43, G], [43, G7], [45, Am], [40, Em], [48, Cmaj], [41, F], [43, G7], [43, G], [48, Cmaj], [48, Cmaj]];
export const DEMO_SECONDS = 13.6;

export function demoBacking(rate) {
  const n = Math.round(DEMO_SECONDS * rate), L = new Float32Array(n), R = new Float32Array(n), hz = m => 440 * 2 ** ((m + TUNE - 69) / 12);
  // 一顆音：基頻加兩個泛音，高的泛音先消失；左右差一點點，聽起來才寬。
  const note = (at, midi, gain, decay, pan, tone) => {
    const f = hz(midi), from = Math.round(at * rate), len = Math.min(n - from, Math.round(decay * 5 * rate)), gl = gain * Math.cos((pan + 1) * Math.PI / 4), gr = gain * Math.sin((pan + 1) * Math.PI / 4);
    for (let i = 0; i < len; ++i) {
      const t = i / rate, w = 2 * Math.PI * f * t, e = Math.min(1, t / .006) * Math.exp(-t / decay) * Math.min(1, (len - i) / (rate * .02));
      const v = e * (Math.sin(w) + tone * Math.exp(-t / (decay * .45)) * Math.sin(2 * w) + tone * .5 * Math.exp(-t / (decay * .16)) * Math.sin(4 * w));
      L[from + i] += v * gl; R[from + i] += v * gr;
    }
  };
  let s = 20261230;
  const noise = () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 2147483648 - 1; };
  const shaker = (at, gain) => { let last = 0; for (let i = 0, from = Math.round(at * rate); i < rate * .05 && from + i < n; ++i) { const x = noise(), v = (x - last) * gain * Math.exp(-i / rate / .012) * Math.min(1, i / (rate * .003)); last = x; L[from + i] += v * .8; R[from + i] += v; } };
  const thump = (at, gain) => { for (let i = 0, from = Math.round(at * rate), w = 0; i < rate * .22 && from + i < n; ++i) { const t = i / rate; w += 2 * Math.PI * (52 + 70 * Math.exp(-t / .025)) / rate; const v = gain * Math.sin(w) * Math.exp(-t / .07) * Math.min(1, t / .003); L[from + i] += v; R[from + i] += v; } };
  CHORDS.forEach(([root, tones], k) => {
    const at = BEATS[k], step = (BEATS[k + 1] - at) / 3, last = k >= 14;
    note(at, root, .15, last ? 1.1 : .5, 0, .35);
    if (k % 2 === 0 && !last) thump(at, .2);
    // 三連音分解和弦：低、高、中
    [tones[0], tones[2], tones[1]].forEach((m, j) => { if (k < 15) note(at + j * step, m + 12, .055 + (j === 0 ? .012 : 0), last ? .9 : .42, [-.45, .45, .1][j], .5); });
    if (k === 15) tones.forEach((m, j) => note(at + j * .03, m + 12, .05, 1, [-.4, .4, 0][j], .5));
    else [0, 1, 2].forEach(j => shaker(at + j * step, j === 0 ? .03 : .016));
  });
  return [L, R];
}
