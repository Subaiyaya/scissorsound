// SPDX-License-Identifier: AGPL-3.0-only
// 頻譜分析與繪圖，全部在瀏覽器內完成，不會送出任何音訊。
"use strict";
const Scope = (() => {
 const N = 2048, COLS = 640, FMAX = 22050, GUTTER = 36, PAD = 9;
 const INK = "#1E2433", SUB = "#5A6070", COBALT = "#2F62AB", LINE = "#E3DFD6";
 const FONT = "Air,'Microsoft JhengHei UI',system-ui,sans-serif";
 const art = {};
 for (const n of ["ink-scissors", "cloud-pale"]) { art[n] = new Image(); art[n].src = "art/" + n + ".webp"; }

 // 基底 2 FFT，窗函數與 AnalyserNode 相同（Blackman），讓平均曲線與即時曲線的 dB 可直接對照。
 const win = Float32Array.from({length: N}, (_, i) => .42 - .5 * Math.cos(2 * Math.PI * i / N) + .08 * Math.cos(4 * Math.PI * i / N));
 const cos = Float32Array.from({length: N / 2}, (_, i) => Math.cos(2 * Math.PI * i / N));
 const sin = Float32Array.from({length: N / 2}, (_, i) => Math.sin(2 * Math.PI * i / N));
 const rev = new Uint16Array(N);
 for (let i = 1; i < N; i++) rev[i] = rev[i >> 1] >> 1 | (i & 1 ? N >> 1 : 0);
 function fft(re, im) {
  for (let size = 2; size <= N; size *= 2) {
   const half = size / 2, step = N / size;
   for (let i = 0; i < N; i += size) for (let j = 0, k = 0; j < half; j++, k += step) {
    const a = i + j, b = a + half;
    const x = re[b] * cos[k] + im[b] * sin[k], y = im[b] * cos[k] - re[b] * sin[k];
    re[b] = re[a] - x; im[b] = im[a] - y; re[a] += x; im[a] += y;
   }
  }
 }
 function analyze(buffer, gainDb = 0) {
  const chans = Array.from({length: buffer.numberOfChannels}, (_, i) => buffer.getChannelData(i));
  const len = buffer.length, hz = buffer.sampleRate / N, bins = Math.min(N / 2, Math.floor(FMAX / hz) + 1);
  const grid = new Float32Array(COLS * bins), mean = new Float64Array(bins);
  const re = new Float32Array(N), im = new Float32Array(N), gain = 10 ** (gainDb / 20) / chans.length;
  const each = len / COLS > N ? 3 : 1, sum = new Float64Array(bins);
  for (let c = 0; c < COLS; c++) {
   sum.fill(0);
   for (let e = 0; e < each; e++) {
    const from = Math.round((c + (e + .5) / each) * len / COLS - N / 2);
    im.fill(0);
    for (let i = 0; i < N; i++) {
     let v = 0; const at = from + i;
     if (at >= 0 && at < len) for (const ch of chans) v += ch[at];
     re[rev[i]] = v * gain * win[i];
    }
    fft(re, im);
    for (let b = 0; b < bins; b++) sum[b] += (re[b] * re[b] + im[b] * im[b]) / (N * N);
   }
   for (let b = 0; b < bins; b++) {
    const p = sum[b] / each; mean[b] += p / COLS;
    // 頻譜圖加上每八度 4.5 dB 的顯示傾斜，兩張圖用同一把尺。
    grid[c * bins + b] = 10 * Math.log10(p + 1e-14) + 4.5 * Math.log2(Math.max(b * hz, 60) / 1000);
   }
  }
  const pick = Array.from({length: 6000}, (_, i) => grid[Math.floor(i * grid.length / 6000)]).sort((a, b) => a - b);
  const curve = [];
  for (let i = 0; i < 220; i++) {
   const lo = Math.floor(i * bins / 220), hi = Math.max(lo + 1, Math.floor((i + 1) * bins / 220));
   let p = 0; for (let b = lo; b < hi; b++) p += mean[b];
   curve.push([(lo + hi - 1) / 2 * hz, 10 * Math.log10(p / (hi - lo) + 1e-14)]);
  }
  return {grid, bins, hz, curve, top: pick[Math.floor(pick.length * .985)]};
 }
 function peaks(buffer, count = 180) {
  const s = buffer.getChannelData(0), out = [];
  for (let i = 0; i < count; i++) {
   let p = 0;
   for (let j = Math.floor(i * s.length / count), end = (i + 1) * s.length / count; j < end; j++) p = Math.max(p, Math.abs(s[j]));
   out.push(p);
  }
  const max = Math.max(.001, ...out);
  return out.map(p => p / max);
 }

 const ramp = stops => Array.from({length: 256}, (_, i) => {
  const x = i / 255 * (stops.length - 1), k = Math.min(stops.length - 2, Math.floor(x)), t = x - k;
  return stops[k].map((v, j) => v + (stops[k + 1][j] - v) * t);
 });
 const PRINT = ramp([[251, 248, 240], [196, 217, 234], [104, 147, 200], [52, 94, 160], [28, 44, 88]]);
 const AIR = ramp([[232, 245, 253], [150, 211, 246], [54, 158, 232], [10, 104, 204], [6, 58, 142]]);
 function tile(spec, top, f0, f1, w, h, colors) {
  const key = [f0, f1, w, h, colors === AIR].join();
  spec.tiles ||= {};
  if (spec.tiles[key]) return spec.tiles[key];
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  const g = c.getContext("2d"), img = g.createImageData(w, h);
  let seed = 7;
  for (let y = 0; y < h; y++) {
   const hi = f1 - (f1 - f0) * y / h, lo = f1 - (f1 - f0) * (y + 1) / h;
   const b0 = Math.min(spec.bins - 1, Math.max(0, Math.round(lo / spec.hz))), b1 = Math.min(spec.bins - 1, Math.max(b0, Math.round(hi / spec.hz) - 1));
   for (let x = 0; x < w; x++) {
    const col = Math.floor(x * COLS / w) * spec.bins;
    let v = -200; for (let b = b0; b <= b1; b++) v = Math.max(v, spec.grid[col + b]);
    seed = (seed * 16807) % 2147483647;
    v = (v - top + 56) / 56; v = Math.max(0, Math.min(1, v));
    v = Math.max(0, Math.min(1, v + (seed / 2147483647 - .5) * .16 * Math.min(1, v * 3)));
    const rgb = colors[Math.round(v * 255)], at = 4 * (y * w + x);
    img.data[at] = rgb[0]; img.data[at + 1] = rgb[1]; img.data[at + 2] = rgb[2]; img.data[at + 3] = 255;
   }
  }
  g.putImageData(img, 0, 0);
  if (Object.keys(spec.tiles).length > 5) spec.tiles = {};
  return spec.tiles[key] = c;
 }
 function fit(canvas) {
  const w = canvas.clientWidth, h = canvas.clientHeight, d = Math.min(3, window.devicePixelRatio || 1);
  if (!w || !h) return null;
  if (canvas.width !== Math.round(w * d) || canvas.height !== Math.round(h * d)) { canvas.width = Math.round(w * d); canvas.height = Math.round(h * d); }
  const g = canvas.getContext("2d"); g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, w, h);
  return {g, w, h, d};
 }
 function sheet(g, x, y, w, h) {
  g.save(); g.shadowColor = "rgba(30,36,51,.24)"; g.shadowBlur = 7; g.shadowOffsetY = 2; g.fillStyle = "#FFFEFA";
  g.fillRect(x - 4, y - 4, w + 8, h + 8); g.restore();
 }
 function dashed(g, x, y, w, h) {
  g.save(); g.setLineDash([6, 5]); g.strokeStyle = "#A3A8B2"; g.lineWidth = 1.5; g.strokeRect(x, y, w, h); g.restore();
 }
 const hertz = v => Math.round(v).toLocaleString("en-US") + " Hz";

 // which 0＝修復前（剪掉），1＝修復後（貼回去）。reveal 是紙條落下的進度。
 function print(canvas, deck, which, reveal = 1) {
  const f = fit(canvas); if (!f) return;
  const {g, w, h, d} = f, x0 = GUTTER, x1 = w - PAD, y0 = 9, y1 = h - 9, pw = x1 - x0;
  const y = hz => y1 - hz / FMAX * (y1 - y0);
  g.font = "600 11px " + FONT; g.fillStyle = SUB; g.textAlign = "right"; g.textBaseline = "middle";
  for (const k of [5, 10, 15, 20]) g.fillText(k + "k", x0 - 10, y(k * 1000));
  const spec = which ? deck.B : deck.A, cut = deck.cut;
  if (!spec) {
   dashed(g, x0, y0, pw, y1 - y0);
   const img = art["cloud-pale"], iw = Math.min(150, pw * .42), ih = iw * .48;
   if (img.complete) { g.globalAlpha = .8; g.drawImage(img, x0 + (pw - iw) / 2, y0 + (y1 - y0 - ih) / 2, iw, ih); g.globalAlpha = 1; }
   return;
  }
  const top = deck.A.top, seam = cut ? y(cut) : y0;
  const paste = (f0, f1, yy, hh, colors) => g.drawImage(tile(spec, top, f0, f1, Math.round(pw * d), Math.max(1, Math.round(hh * d)), colors), x0, yy, pw, hh);
  if (cut && !which) dashed(g, x0, y0, pw, seam - y0);
  sheet(g, x0, seam, pw, y1 - seam); paste(0, cut || FMAX, seam, y1 - seam, PRINT);
  if (!cut) return;
  if (!which) {
   g.save(); g.setLineDash([7, 5]); g.strokeStyle = INK; g.lineWidth = 2; g.beginPath(); g.moveTo(x0 - 8, seam - 4); g.lineTo(w, seam - 4); g.stroke(); g.restore();
   g.font = "800 15px " + FONT; g.textAlign = "left"; g.textBaseline = "alphabetic"; g.fillStyle = INK;
   g.fillText(hertz(cut), x0 + 9, Math.max(y0 + 15, seam - 12));
   const s = art["ink-scissors"]; if (s.complete) g.drawImage(s, x1 - 50, seam - 21, 48, 35);
   return;
  }
  if (reveal <= 0) { dashed(g, x0, y0, pw, seam - y0); return; }
  const hh = seam - y0;
  g.save(); g.globalAlpha = Math.min(1, reveal * 1.6);
  g.translate(x0 + pw / 2, y0 + hh / 2 - (1 - reveal) * 26); g.rotate((-.35 - (1 - reveal) * 3) * Math.PI / 180); g.translate(-x0 - pw / 2, -y0 - hh / 2);
  sheet(g, x0, y0, pw, hh); paste(cut, FMAX, y0, hh, AIR);
  g.fillStyle = "#FFFEFA"; g.beginPath(); g.moveTo(x0 - 4, seam + 3);
  for (let i = 0; i <= 44; i++) g.lineTo(x0 - 4 + (pw + 8) * i / 44, seam - 1.6 - 1.8 * Math.abs(Math.sin(i * 12.9898) * 43758.5453 % 1));
  g.lineTo(x1 + 4, seam + 3); g.fill(); g.restore();
  if (reveal >= 1) for (const [at, turn] of [[.13, -5], [.84, 4]]) {
   g.save(); g.translate(x0 + pw * at, seam); g.rotate(turn * Math.PI / 180);
   g.fillStyle = "rgba(222,199,140,.82)"; g.fillRect(-28, -9, 56, 18);
   g.fillStyle = "rgba(255,255,255,.2)"; for (let i = -26; i < 28; i += 8) g.fillRect(i, -9, 3, 18);
   g.restore();
  }
 }

 function wave(canvas, bars, at) {
  const f = fit(canvas); if (!f) return;
  const {g, w, h} = f, n = Math.min(bars.length, Math.floor(w / 3.4)), step = w / n;
  for (let i = 0; i < n; i++) {
   let p = 0; for (let j = Math.floor(i * bars.length / n); j < (i + 1) * bars.length / n; j++) p = Math.max(p, bars[j]);
   const v = Math.max(2, p * (h - 10)); g.fillStyle = i / n < at ? COBALT : "#A9BFDA"; g.fillRect(i * step, (h - v) / 2, step - 1.2, v);
  }
  g.fillStyle = INK; g.fillRect(Math.min(w - 2, w * at), 0, 2, h);
 }

 const box = (w, h) => ({x0: 38, x1: w - 10, y0: 30, y1: h - 24});
 function range(deck) {
  const all = deck.A.curve.map(p => p[1]), top = Math.ceil((Math.max(...all) + 4) / 10) * 10;
  return [top, top - 100];
 }
 function curve(canvas, deck, active, live, probe) {
  const f = fit(canvas); if (!f) return null;
  const {g, w, h} = f, {x0, x1, y0, y1} = box(w, h);
  const [top, floor] = deck.A ? range(deck) : [-20, -120];
  const X = hz => x0 + hz / FMAX * (x1 - x0), Y = db => y0 + (top - Math.max(floor, Math.min(top, db))) / (top - floor) * (y1 - y0);
  g.font = "600 11px " + FONT; g.textBaseline = "middle"; g.lineWidth = 1;
  if (deck.cut) { g.fillStyle = "#E3F0F9"; g.fillRect(X(deck.cut), y0, x1 - X(deck.cut), y1 - y0); }
  g.strokeStyle = LINE; g.fillStyle = SUB;
  for (let db = top; db >= floor; db -= 25) { g.beginPath(); g.moveTo(x0, Y(db)); g.lineTo(x1, Y(db)); g.stroke(); g.textAlign = "right"; g.fillText(String(db).replace("-", "−"), x0 - 7, Y(db)); }
  g.textAlign = "center";
  for (const k of [5, 10, 15, 20]) { g.beginPath(); g.moveTo(X(k * 1000), y0); g.lineTo(X(k * 1000), y1); g.stroke(); g.fillText(k + "k", X(k * 1000), y1 + 13); }
  if (!deck.A) return null;
  const path = points => { points.forEach(([hz, db], i) => i ? g.lineTo(X(hz), Y(db)) : g.moveTo(X(hz), Y(db))); };
  if (deck.B && deck.cut) {
   const above = s => s.curve.filter(p => p[0] >= deck.cut);
   g.fillStyle = "rgba(38,140,222,.3)"; g.beginPath(); path(above(deck.B)); above(deck.A).reverse().forEach(([hz, db]) => g.lineTo(X(hz), Y(db))); g.fill();
  }
  if (live) {
   // 截頻以上用藍色，切到 A 時這一段會直接消失
   const paint = g.createLinearGradient(x0, 0, x1, 0), at = (deck.cut || FMAX) / FMAX;
   paint.addColorStop(0, "#E0CFB2"); paint.addColorStop(Math.min(1, at), "#E0CFB2");
   if (at < 1) { paint.addColorStop(at, "#5FAFE6"); paint.addColorStop(1, "#5FAFE6"); }
   g.fillStyle = paint; g.beginPath(); g.moveTo(x0, y1);
   const n = Math.floor((x1 - x0) / 3);
   for (let i = 0; i < n; i++) {
    const b0 = Math.floor(i / n * FMAX / live.hz), b1 = Math.max(b0 + 1, Math.floor((i + 1) / n * FMAX / live.hz));
    let v = -200; for (let b = b0; b < b1 && b < live.data.length; b++) v = Math.max(v, live.data[b]);
    g.lineTo(x0 + i * 3, Y(v)); g.lineTo(x0 + i * 3 + 2, Y(v));
   }
   g.lineTo(x1, y1); g.fill();
  }
  g.lineJoin = "round";
  if (deck.B) { g.strokeStyle = INK; g.lineWidth = active ? 2.4 : 1.4; g.beginPath(); path(deck.B.curve); g.stroke(); }
  g.strokeStyle = active && deck.B ? "#777E8C" : COBALT; g.lineWidth = active && deck.B ? 1.5 : 2.4; g.setLineDash([5, 4]); g.beginPath(); path(deck.A.curve); g.stroke(); g.setLineDash([]);
  if (deck.cut) {
   const x = X(deck.cut), text = hertz(deck.cut);
   g.strokeStyle = COBALT; g.lineWidth = 2; g.setLineDash([6, 4]); g.beginPath(); g.moveTo(x, y0 - 4); g.lineTo(x, y1); g.stroke(); g.setLineDash([]);
   g.font = "700 12px " + FONT; const tw = g.measureText(text).width + 16, left = Math.min(x1 - tw, Math.max(x0, x - tw / 2));
   g.fillStyle = COBALT; g.beginPath(); g.roundRect(left, y0 - 25, tw, 22, 5); g.fill(); g.fillStyle = "#fff"; g.textAlign = "left"; g.fillText(text, left + 8, y0 - 13.5);
  }
  if (probe == null || probe < x0 || probe > x1) return null;
  const hz = (probe - x0) / (x1 - x0) * FMAX, near = s => s.curve[Math.min(s.curve.length - 1, Math.max(0, Math.floor(hz / s.hz * 220 / s.bins)))][1];
  g.strokeStyle = INK; g.lineWidth = 1; g.beginPath(); g.moveTo(probe, y0); g.lineTo(probe, y1); g.stroke();
  const values = [deck.A, deck.B].filter(Boolean).map(near);
  values.forEach((v, i) => { g.fillStyle = i ? INK : "#777E8C"; g.beginPath(); g.arc(probe, Y(v), 3.5, 0, 7); g.fill(); });
  return {hz, values};
 }
 return {analyze, peaks, print, wave, curve, art, N, GUTTER, PAD};
})();
