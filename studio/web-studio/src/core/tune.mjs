// SPDX-License-Identifier: AGPL-3.0-only
// 手動逐音修音核心（純自研演算法，移植自 CoverStudioPro/core/analysis/{pitch,notes}.cpp 與 core/render/take.cpp）。
// 不碰瀏覽器或外部套件，播放預覽與最終匯出共用這一份，未編輯片段直接旁通零運算。

const PI = Math.PI;
const clamp = (v, lo, hi) => v < lo ? lo : v > hi ? hi : v;
const lerp = (a, b, t) => a + (b - a) * t;
const ease = t => 0.5 - 0.5 * Math.cos(PI * clamp(t, 0, 1));

export const MAX_SHIFT = 12;
export const MIN_NOTE_SEC = 0.03;
export const MIN_STRETCH = 0.5;
export const MAX_STRETCH = 2.0;

export const hzToMidi = hz => hz > 0 ? 69 + 12 * Math.log2(hz / 440) : 0;
export const midiToHz = m => 440 * Math.pow(2, (m - 69) / 12);

// 是否有實際的手動編輯：沒有就完全旁通（逐樣本保留原音）。
export function hasActiveTune(tune) {
  if (!tune || !Array.isArray(tune.notes) || !tune.notes.length) return false;
  for (const n of tune.notes) {
    if (Math.abs(n.shift) > 1e-6 || n.start !== n.srcStart || n.end !== n.srcEnd) return true;
  }
  return false;
}

// 供引擎快取比對用的精簡鍵；未實際編輯時一律回傳 null。
export function tuneKey(tune) {
  if (!hasActiveTune(tune)) return null;
  return tune.notes.map(n => [n.srcStart, n.srcEnd, n.start, n.end, Math.round(n.origPitch * 1000), Math.round(n.shift * 1000)]);
}

// 驗證 clip.tune 結構，壞資料直接回傳原因字串，正常回傳 null。
export function checkTune(tune, sourceFrames) {
  if (tune === undefined || tune === null) return null;
  if (typeof tune !== 'object' || !Array.isArray(tune.notes)) return '修音資料格式錯誤';
  let prevSrc = 0, prevOut = 0;
  for (let i = 0; i < tune.notes.length; ++i) {
    const n = tune.notes[i];
    if (!n || typeof n !== 'object') return `修音音符 ${i} 損壞`;
    if (typeof n.id !== 'string' || !n.id) return `修音音符 ${i} 缺少編號`;
    if (!Number.isInteger(n.srcStart) || !Number.isInteger(n.srcEnd) || n.srcStart < prevSrc || n.srcEnd <= n.srcStart || n.srcEnd > sourceFrames) return `修音音符 ${i} 原音區間異常`;
    if (!Number.isInteger(n.start) || !Number.isInteger(n.end) || n.start < prevOut || n.end <= n.start || n.end > sourceFrames) return `修音音符 ${i} 輸出區間異常`;
    if (typeof n.origPitch !== 'number' || !Number.isFinite(n.origPitch) || n.origPitch < 12 || n.origPitch > 127) return `修音音符 ${i} 原始音高異常`;
    if (typeof n.shift !== 'number' || !Number.isFinite(n.shift) || n.shift < -MAX_SHIFT || n.shift > MAX_SHIFT) return `修音音符 ${i} 移調量異常`;
    prevSrc = n.srcEnd;
    prevOut = n.end;
  }
  return null;
}

function monoMix(channels) {
  if (channels.length === 1) return channels[0];
  const a = channels[0], b = channels[1], n = a.length, out = new Float32Array(n);
  for (let i = 0; i < n; ++i) out[i] = 0.5 * (a[i] + b[i]);
  return out;
}

// 單窗音高偵測（差值正規化自相關 + 全取樣率拋物線內插，避開低八度倍頻誤判）。
function pitchFrame(x, offset, len, sr, workA, workC) {
  const step = Math.max(1, Math.floor(sr / 16000));
  const m = Math.floor(len / step);
  const lo = Math.max(2, Math.floor(sr / (step * 1500)));
  const hi = Math.min((m >> 1) - 2, Math.floor(sr / (65 * step)));
  if (hi <= lo + 2) return {f: 0, conf: 0, rms: 0};

  let mean = 0;
  for (let i = 0; i < m; ++i) {
    let s = 0;
    const base = offset + i * step;
    for (let j = 0; j < step; ++j) s += x[base + j];
    const v = s / step;
    workA[i] = v;
    mean += v;
  }
  mean /= m;
  let energy = 0;
  for (let i = 0; i < m; ++i) {
    const v = workA[i] - mean;
    workA[i] = v;
    energy += v * v;
  }
  const rms = Math.sqrt(energy / m);
  if (energy / m < 1e-8) return {f: 0, conf: 0, rms};

  const corrA = d => {
    let ab = 0, aa = 0, bb = 0;
    const lim = m - d;
    for (let i = 0; i < lim; i += 2) {
      const u = workA[i], v = workA[i + d];
      ab += u * v; aa += u * u; bb += v * v;
    }
    return 2 * ab / (aa + bb + 1e-16);
  };
  const corrX = d => {
    let ab = 0, aa = 0, bb = 0;
    const lim = len - d, stride = Math.max(1, step >> 1);
    for (let i = 0; i < lim; i += stride) {
      const u = x[offset + i], v = x[offset + i + d];
      ab += u * v; aa += u * u; bb += v * v;
    }
    return 2 * ab / (aa + bb + 1e-16);
  };

  let peak = 0;
  for (let k = lo - 1; k <= hi + 1; ++k) {
    const val = corrA(k);
    workC[k] = val;
    if (k > lo && workC[k - 1] >= workC[k - 2] && workC[k - 1] > val) {
      if (workC[k - 1] > peak) peak = workC[k - 1];
    }
  }
  if (peak < 0.62) return {f: 0, conf: 0, rms};

  const candidates = [];
  let strongest = 0;
  for (let k = lo; k <= hi; ++k) {
    if (workC[k] >= 0.50 && workC[k] >= workC[k - 1] && workC[k] > workC[k + 1]) {
      let p = k * step, best = -2;
      const sLo = Math.max(2, (k - 1) * step), sHi = Math.min(len - 3, (k + 1) * step);
      for (let j = sLo; j <= sHi; ++j) {
        const q = corrX(j);
        if (q > best) { p = j; best = q; }
      }
      const l = corrX(p - 1), u = corrX(p + 1);
      const denom = Math.min(-1e-12, l + u - 2 * best);
      const frac = clamp(0.5 * (l - u) / denom, -0.5, 0.5);
      const strength = Math.min(1, best + 0.25 * (u - l) * frac);
      candidates.push({f: sr / (p + frac), conf: strength});
      if (strength > strongest) strongest = strength;
      if (strength >= 0.97) break;
    }
  }
  for (const cand of candidates) {
    if (cand.conf >= 0.97 * strongest) return {f: cand.f, conf: cand.conf, rms};
  }
  return {f: 0, conf: 0, rms};
}

// 整段音檔（或單聲道陣列）逐幀音高追蹤（10 ms 步距）。
export function trackPitch(channelsOrMono, rate = 48000) {
  const mono = Array.isArray(channelsOrMono) ? monoMix(channelsOrMono) : channelsOrMono;
  const n = mono.length;
  const w = Math.round(rate / 25);
  const hop = Math.round(rate / 100);
  const count = n >= w ? Math.floor((n - w) / hop) + 1 : 0;
  const pos = new Int32Array(count);
  const hz = new Float32Array(count);
  const midi = new Float32Array(count);
  const conf = new Float32Array(count);
  const env = new Float32Array(count);
  const step = Math.max(1, Math.floor(rate / 16000));
  const m = Math.floor(w / step);
  const workA = new Float64Array(m + 2);
  const workC = new Float64Array(m + 4);
  const halfW = w >> 1;

  for (let i = 0; i < count; ++i) {
    const start = i * hop;
    const r = pitchFrame(mono, start, w, rate, workA, workC);
    pos[i] = start + halfW;
    hz[i] = r.f;
    midi[i] = r.f > 0 ? hzToMidi(r.f) : 0;
    conf[i] = r.conf;
    env[i] = r.rms;
  }
  return {rate, hop, win: w, length: n, count, pos, hz, midi, conf, env};
}

// 信心加權溫莎化音高中心（避免慢抖音把中心拉偏）。
function noteCenter(track, l, r) {
  const vals = [];
  let total = 0;
  for (let i = l; i < r; ++i) {
    if (track.hz[i] > 0) {
      const w = 1 / Math.max(0.001, 1.001 - track.conf[i]);
      vals.push([track.midi[i], w]);
      total += w;
    }
  }
  if (!vals.length) return -1;
  vals.sort((a, b) => a[0] - b[0]);
  const mid = vals[vals.length >> 1][0];
  let sum = 0;
  for (const [v, w] of vals) sum += clamp(v - mid, -0.45, 0.45) * w;
  return mid + sum / total;
}

// 將連續音高軌切成音符塊（保留抖音與滑音，不切成 40–80 ms 碎音）。
export function segmentNotes(track) {
  const {count, rate, length: n, pos, hz, midi, conf} = track;
  const half = Math.round(rate / 200);
  const contour = new Float64Array(count);
  for (let i = 0; i < count; ++i) contour[i] = hz[i] > 0 ? midi[i] : -1;

  const median = (l, r) => {
    const a = [];
    for (let j = l; j < r; ++j) if (hz[j] > 0) a.push(contour[j]);
    if (!a.length) return -1;
    a.sort((u, v) => u - v);
    return 0.5 * (a[a.length >> 1] + a[(a.length - 1) >> 1]);
  };

  const notes = [];
  let seq = 0;
  for (let a = 0; a < count;) {
    if (!(hz[a] > 0)) { ++a; continue; }
    let b = a + 1;
    while (b < count) {
      if (!(hz[b] > 0)) {
        if (b + 1 >= count || !(hz[b + 1] > 0) || Math.abs(midi[b - 1] - midi[b + 1]) > 1.2) break;
        b += 2;
      } else {
        ++b;
      }
    }
    // 偵測抖音周期並在分界決策時暫時平滑（不影響原曲線與渲染）。
    const smooth = new Float64Array(b - a);
    for (let i = a; i < b; ++i) {
      let turns = 0, sign = 0;
      const j0 = Math.max(a + 5, i - 22), j1 = Math.min(b, i + 23);
      for (let j = j0; j < j1; ++j) {
        if (!(hz[j] > 0) || !(hz[j - 5] > 0)) continue;
        const d = contour[j] - contour[j - 5];
        if (Math.abs(d) < 0.65 || Math.abs(d) > 3.5) continue;
        const dir = d > 0 ? 1 : -1;
        if (sign && dir !== sign) ++turns;
        sign = dir;
      }
      if (turns < 3 || !(hz[i] > 0)) { smooth[i - a] = contour[i]; continue; }
      let sum = 0, weight = 0;
      for (let j = Math.max(a, i - 8); j < Math.min(b, i + 9); ++j) {
        if (!(hz[j] > 0) || Math.abs(contour[j] - contour[i]) > 3.5) continue;
        sum += contour[j]; ++weight;
      }
      smooth[i - a] = weight ? sum / weight : contour[i];
    }
    for (let i = a; i < b; ++i) contour[i] = smooth[i - a];

    const emit = (l, r) => {
      if (r - l < 5) return;
      let center = noteCenter(track, l, r), cSum = 0, modulated = 0;
      for (let i = l; i < r; ++i) {
        cSum += conf[i];
        if (hz[i] > 0 && Math.abs(contour[i] - midi[i]) > 0.2) ++modulated;
      }
      const avgConf = cSum / (r - l);
      if (modulated > (r - l) / 3) center = median(l, r);
      if (center < 12 || center > 127 || (r - l < 8 && avgConf < 0.78)) return;
      let s0 = Math.max(0, pos[l] - half);
      let s1 = Math.min(n, pos[r - 1] + half);
      if (notes.length && s0 < notes[notes.length - 1].srcEnd) s0 = notes[notes.length - 1].srcEnd;
      if (s1 <= s0 + Math.round(MIN_NOTE_SEC * rate)) return;
      notes.push({
        id: `n${++seq}`,
        srcStart: s0,
        srcEnd: s1,
        start: s0,
        end: s1,
        origPitch: Math.round(center * 1000) / 1000,
        shift: 0
      });
    };

    let l = a;
    for (let i = a + 8; i + 8 <= b;) {
      const change = j => {
        let left = median(Math.max(l, j - 11), j);
        let right = median(j, Math.min(b, j + 11));
        if (left < 0 || right < 0) return 0;
        let step = Math.abs(right - left);
        if (step < 0.78) {
          if (j - l < 22 || b - j < 22) return 0;
          const before = median(j - 22, j - 5), after = median(j + 5, j + 22);
          if (before < 0 || after < 0 || Math.abs(before - after) < 0.65 || step < 0.42 ||
              Math.abs(before - left) > 0.24 || Math.abs(after - right) > 0.24) return 0;
          left = before; right = after; step = Math.abs(right - left);
        }
        if (step < 2.3 && j + 15 <= b) {
          const back = median(j + 9, j + 15);
          if (back >= 0 && Math.abs(back - left) < 0.62) return 0;
        }
        let votes = 0;
        const dir = right > left ? 1 : -1;
        for (let k = j; k < j + 8; ++k) if (hz[k] > 0 && (contour[k] - left) * dir > 0.56) ++votes;
        if (votes < 7) return 0;
        const sharp = Math.abs(median(j - 3, j) - median(j, j + 3));
        return step + 0.5 * sharp;
      };
      let best = change(i);
      if (!best) { ++i; continue; }
      let cut = i;
      for (let j = i + 1; j <= Math.min(b - 8, i + 6); ++j) {
        const v = change(j);
        if (v > best) { best = v; cut = j; }
      }
      emit(l, cut);
      l = cut;
      i = cut + 8;
    }
    emit(l, b);
    a = b;
  }
  return notes;
}

// 分析音檔（快取在 WeakMap，同一份音檔只算一次）。
const analysisCache = new WeakMap();
export function analyzeSource(channels, rate = 48000) {
  const key = channels[0];
  let cached = analysisCache.get(key);
  if (cached && cached.rate === rate) return cached;
  const track = trackPitch(channels, rate);
  const notes = segmentNotes(track);
  cached = {rate, track, notes};
  analysisCache.set(key, cached);
  return cached;
}

// ===== 波形合成引擎（PSOLA + WSOLA 休止/子音床）=====

function sampleAt(x, pos) {
  const p = clamp(pos, 0, x.length - 1);
  const i = Math.floor(p);
  const j = i + 1 < x.length ? i + 1 : i;
  return x[i] + (x[j] - x[i]) * (p - i);
}

function sourceMap(t, n, m, guard) {
  const pad = Math.min(guard, n >> 2, m >> 2);
  return t + (n - m) * clamp((t - pad) / Math.max(1, m - 1 - 2 * pad), 0, 1);
}

// WSOLA 重疊床：供無聲段、子音、休止符伸縮使用，不改變音高。支援單／雙聲道共享位移以保立體聲相位。
function wsolaBed(mono, channels, srcOff, n, m, sr) {
  const chCount = channels.length;
  if (n === m) {
    return channels.map(c => c.slice(srcOff, srcOff + n));
  }
  const outs = Array.from({length: chCount}, () => new Float32Array(m));
  if (n <= 0 || m <= 0) return outs;
  // 靜音直接輸出 0
  let pk = 0;
  for (let i = 0; i < n; ++i) { const a = Math.abs(mono[srcOff + i]); if (a > pk) pk = a; }
  if (pk < 1e-6) return outs;

  const h = Math.min(Math.floor(sr / 125), n >> 2, m >> 2);
  if (h < 16) {
    for (let ch = 0; ch < chCount; ++ch) {
      const src = channels[ch].subarray(srcOff, srcOff + n), y = outs[ch];
      for (let j = 0; j < m; ++j) y[j] = sampleAt(src, sourceMap(j, n, m, h));
    }
    return outs;
  }

  let prev = 0;
  for (let t = 0; t < m; t += h) {
    const len = Math.min(h, m - t);
    let at = clamp(Math.round(sourceMap(t, n, m, h)), 0, n - len);
    if (t + 2 * h >= m) {
      at = Math.max(0, n - m + t);
    } else if (t > 0) {
      let best = -2;
      const guess = at, span = Math.min((h * 3) >> 2, Math.floor(sr / 200));
      const score = k => {
        let xy = 0, xx = 1e-12, yy = 1e-12;
        for (let i = 0; i < len; i += 4) {
          const a = mono[srcOff + Math.min(prev + i, n - 1)];
          const b = mono[srcOff + k + i];
          xy += a * b; xx += a * a; yy += b * b;
        }
        return 2 * xy / (xx + yy) - 0.08 * Math.abs(k - guess) / Math.max(1, span);
      };
      const kLo = Math.max(0, guess - span), kHi = Math.min(guess + span, n - len);
      for (let k = kLo; k <= kHi; k += 4) {
        const s = score(k);
        if (s > best) { best = s; at = k; }
      }
      const near = at;
      for (let k = Math.max(0, near - 3); k <= Math.min(near + 3, n - len); ++k) {
        const s = score(k);
        if (s > best) { best = s; at = k; }
      }
    }
    const denom = Math.max(1, Math.min(len, n - prev) - 1);
    for (let ch = 0; ch < chCount; ++ch) {
      const src = channels[ch], y = outs[ch];
      for (let i = 0; i < len; ++i) {
        const a = prev + i;
        const w = a >= n ? 1 : ease(i / denom);
        const sa = src[srcOff + Math.min(n - 1, a)], sb = src[srcOff + at + i];
        y[t + i] = sa + (sb - sa) * w;
      }
    }
    prev = at + len;
  }
  return outs;
}

// 局部週期精細估測（含相關係數，供子音保護與自然抖音保留）。
function localPeriod(mono, srcOff, n, pos, expected) {
  const r = Math.max(8, Math.floor(expected * 0.72));
  const lo = Math.max(2, Math.floor(expected * 0.80));
  const hi = Math.min(n - 3, Math.ceil(expected * 1.25));
  const l = Math.max(0, Math.floor(pos) - r);
  const b = Math.min(n - hi - 1, Math.floor(pos) + r);
  if (b - l < expected * 0.55 || hi <= lo) return {period: expected, corr: 0};

  const stride = Math.max(1, Math.floor(r / 40));
  const corr = lag => {
    let xy = 0, power = 1e-12;
    for (let i = l; i < b; i += stride) {
      const a = mono[srcOff + i], v = mono[srcOff + i + lag];
      xy += a * v; power += a * a + v * v;
    }
    return 2 * xy / power - 0.03 * Math.abs(lag - expected) / expected;
  };

  let k = lo, best = -2;
  for (let j = lo; j <= hi; ++j) {
    const v = corr(j);
    if (v > best) { k = j; best = v; }
  }
  if (best < 0.45) return {period: expected, corr: Math.max(0, best)};
  const a = corr(k - 1), c = corr(k + 1);
  const frac = clamp(0.5 * (a - c) / Math.min(-1e-10, a + c - 2 * best), -0.5, 0.5);
  return {period: k + frac, corr: best};
}

// 單顆音符 PSOLA 移調＋伸縮：
// step = d / ratio：保留原唱抖音與滑音的相對比例，同時精準移動音高；
// 低相關係數（子音／氣音）自動平滑退回 WSOLA 床，不把子音移成金屬聲。
function singNote(mono, channels, srcOff, n, m, sr, origPitch, shift) {
  const chCount = channels.length;
  // 靜音快速路徑
  let pk = 0;
  for (let i = 0; i < n; ++i) { const a = Math.abs(mono[srcOff + i]); if (a > pk) pk = a; }
  if (pk < 1e-6) return Array.from({length: chCount}, () => new Float32Array(m));

  const y = wsolaBed(mono, channels, srcOff, n, m, sr);
  if (Math.abs(shift) < 1e-6 && n === m) return y;
  if (!(origPitch >= 12 && origPitch <= 127)) return y;

  const inputP = sr / midiToHz(origPitch);
  const ratio = Math.pow(2, clamp(shift, -MAX_SHIFT, MAX_SHIFT) / 12);
  const targetP = inputP / ratio;
  if (inputP < 4 || inputP > sr / 45 || targetP < 3) return y;

  const sums = Array.from({length: chCount}, () => new Float32Array(m));
  const weights = new Float32Array(m);
  const voicedW = new Float32Array(m);
  const guard = Math.floor(sr / 200);
  const supLen = Math.max(1, 0.0025 * sr);

  let epoch = 0;
  let est = localPeriod(mono, srcOff, n, epoch, inputP);
  let d = est.period;
  let vCorr = est.corr;

  for (let dst = 0; dst < m;) {
    const where = sourceMap(dst, n, m, guard);
    while (epoch + 0.5 * d < where) {
      epoch += d;
      const exp = clamp(0.65 * d + 0.35 * inputP, 0.78 * inputP, 1.28 * inputP);
      est = localPeriod(mono, srcOff, n, epoch, exp);
      d = est.period;
      vCorr = est.corr;
    }
    // 關鍵：保留原唱抖音與滑音，每個週期精準乘上 1/ratio。
    const step = clamp(d / ratio, 3, sr / 40);
    const radius = Math.max(d, step, inputP) * 1.12;
    const voiced = ease((vCorr - 0.38) / 0.22); // <0.38 子音退回 WSOLA，>0.60 全 PSOLA
    const j0 = Math.max(0, Math.floor(dst - radius));
    const j1 = Math.min(m, Math.ceil(dst + radius) + 1);
    for (let j = j0; j < j1; ++j) {
      const u = epoch + (j - dst);
      if (u < 0 || u > n - 1) continue;
      const support = ease(Math.min(u, n - 1 - u) / supLen);
      const w = ease(1 - Math.abs(j - dst) / radius) * support;
      if (w <= 0) continue;
      weights[j] += w;
      voicedW[j] += w * voiced;
      const i0 = Math.floor(u), i1 = i0 + 1 < n ? i0 + 1 : i0, f = u - i0;
      for (let ch = 0; ch < chCount; ++ch) {
        const src = channels[ch];
        const val = src[srcOff + i0] + (src[srcOff + i1] - src[srcOff + i0]) * f;
        sums[ch][j] += w * val;
      }
    }
    dst += step;
  }

  const edgeFade = Math.max(1, Math.min(Math.round(0.004 * sr), m >> 1));
  for (let j = 0; j < m; ++j) {
    const wt = weights[j];
    if (wt > 1e-5) {
      const vRatio = voicedW[j] / wt;
      const mix = ease(Math.min(j, m - 1 - j) / edgeFade) * ease(wt / 0.22) * vRatio;
      for (let ch = 0; ch < chCount; ++ch) {
        const psola = sums[ch][j] / wt;
        y[ch][j] = y[ch][j] + (psola - y[ch][j]) * mix;
      }
    }
  }
  return y;
}

// 視窗級快取：同一段音檔、裁切區間與修音資料不重複算。
const renderCache = new WeakMap();

// 依 clip.tune 渲染指定裁切範圍 [offset, offset + length]，與實際播放和匯出共用同一路徑。
export function renderClipTune(channels, tune, rate = 48000, offset = 0, length = channels[0].length) {
  const total = channels[0].length;
  const off = clamp(offset, 0, total);
  const len = clamp(length, 0, total - off);
  if (!hasActiveTune(tune) || len <= 0) {
    return channels.map(c => c.subarray(off, off + len));
  }

  const keyStr = `${off}:${len}:${rate}:${JSON.stringify(tuneKey(tune))}`;
  let map = renderCache.get(channels[0]);
  if (!map) { map = new Map(); renderCache.set(channels[0], map); }
  const hit = map.get(keyStr);
  if (hit) return hit;

  // 只處理與 [off, off + len] 相關的區域（加上 50 ms 保護邊界），長錄音裁短也很快。
  const pad = Math.round(rate * 0.05);
  let winStart = Math.max(0, off - pad);
  let winEnd = Math.min(total, off + len + pad);
  const rel = [];
  for (const n of tune.notes) {
    const edited = Math.abs(n.shift) > 1e-6 || n.start !== n.srcStart || n.end !== n.srcEnd;
    const minPos = Math.min(n.srcStart, n.start), maxPos = Math.max(n.srcEnd, n.end);
    if (maxPos > winStart && minPos < winEnd) {
      rel.push(n);
      if (edited) {
        if (minPos - pad < winStart) winStart = Math.max(0, minPos - pad);
        if (maxPos + pad > winEnd) winEnd = Math.min(total, maxPos + pad);
      }
    }
  }
  // 確保視窗起終點不切在任何選入音符的中間
  for (const n of tune.notes) {
    const minPos = Math.min(n.srcStart, n.start), maxPos = Math.max(n.srcEnd, n.end);
    if (minPos < winStart && maxPos > winStart) winStart = minPos;
    if (minPos < winEnd && maxPos > winEnd) winEnd = maxPos;
  }
  const activeNotes = tune.notes.filter(n => n.srcStart >= winStart && n.srcEnd <= winEnd && n.start >= winStart && n.end <= winEnd);
  const winLen = winEnd - winStart;
  const mono = monoMix(channels);
  const chCount = channels.length;
  const out = Array.from({length: chCount}, () => new Float32Array(winLen));

  let a = winStart, b = winStart;
  const fillGap = (endSrc, untilOut) => {
    const gn = endSrc - a, gm = untilOut - b;
    if (gm <= 0) return;
    if (gn === gm) {
      for (let ch = 0; ch < chCount; ++ch) out[ch].set(channels[ch].subarray(a, endSrc), b - winStart);
    } else if (gn > 0) {
      const z = wsolaBed(mono, channels, a, gn, gm, rate);
      for (let ch = 0; ch < chCount; ++ch) out[ch].set(z[ch], b - winStart);
    } else {
      // 兩顆相鄰音被拉開形成新空隙：借用接縫兩側 20 ms 音訊平滑延伸。
      const l = Math.min(a, Math.floor(rate / 50)), r = Math.min(total - a, Math.floor(rate / 50));
      if (l + r > 0) {
        const z = wsolaBed(mono, channels, a - l, l + r, l + gm + r, rate);
        for (let ch = 0; ch < chCount; ++ch) out[ch].set(z[ch].subarray(l, l + gm), b - winStart);
      }
    }
  };

  for (const n of activeNotes) {
    fillGap(n.srcStart, n.start);
    const sn = n.srcEnd - n.srcStart, sm = n.end - n.start;
    if (Math.abs(n.shift) < 1e-6 && sn === sm) {
      for (let ch = 0; ch < chCount; ++ch) out[ch].set(channels[ch].subarray(n.srcStart, n.srcEnd), n.start - winStart);
    } else {
      const z = singNote(mono, channels, n.srcStart, sn, sm, rate, n.origPitch, n.shift);
      for (let ch = 0; ch < chCount; ++ch) out[ch].set(z[ch], n.start - winStart);
    }
    a = n.srcEnd;
    b = n.end;
  }
  fillGap(winEnd, winEnd);

  // 邊界接縫保護：拖拉導致休止壓扁或拉開時，在接縫處做 4 ms 平滑銜接，不動相鄰未編輯音符。
  a = winStart; b = winStart;
  for (const n of activeNotes) {
    const gn = n.srcStart - a, gm = n.start - b;
    const edited = Math.abs(n.shift) > 1e-6 || n.srcStart !== n.start || n.srcEnd !== n.end;
    if (b > winStart && gn !== gm && (gn < rate / 500 || gm < rate / 500)) {
      let fade = Math.min(Math.floor(rate / 250), total - a, n.end - b);
      if (gm > 0 && gn === 0) {
        fade = Math.min(fade, gm >> 1, a);
        for (let i = 0; i < fade; ++i) {
          const k = ease(i / Math.max(1, fade));
          for (let ch = 0; ch < chCount; ++ch) {
            const bi = b - winStart + i, ti = n.start - winStart - 1 - i;
            out[ch][bi] = lerp(channels[ch][a + i], out[ch][bi], k);
            out[ch][ti] = lerp(channels[ch][a - 1 - i], out[ch][ti], k);
          }
        }
      } else if (edited) {
        for (let i = 0; i < fade; ++i) {
          const k = ease(i / Math.max(1, fade));
          for (let ch = 0; ch < chCount; ++ch) {
            const bi = b - winStart + i;
            out[ch][bi] = lerp(channels[ch][a + i], out[ch][bi], k);
          }
        }
      }
    }
    a = n.srcEnd;
    b = n.end;
  }

  const slice = out.map(c => c.slice(off - winStart, off - winStart + len));
  if (map.size > 16) map.delete(map.keys().next().value);
  map.set(keyStr, slice);
  return slice;
}

// ===== 純資料音符編輯動作（供 Doc.change 使用，全程非破壞式）=====

function cloneNotes(notes) {
  return notes.map(n => ({...n}));
}

export function initClipTune(clip, detectedNotes) {
  if (!clip.tune) clip.tune = {notes: cloneNotes(detectedNotes)};
  return clip.tune;
}

export function setNoteShift(clip, noteId, shift) {
  const n = clip.tune?.notes?.find(x => x.id === noteId);
  if (!n) return false;
  const s = Math.round(clamp(shift, -MAX_SHIFT, MAX_SHIFT) * 100) / 100;
  if (Math.abs(n.shift - s) < 1e-6) return false;
  n.shift = s;
  return true;
}

export function moveNoteTiming(clip, noteId, newStart, sourceFrames) {
  const notes = clip.tune?.notes;
  if (!notes) return false;
  const i = notes.findIndex(x => x.id === noteId);
  if (i < 0) return false;
  const n = notes[i], dur = n.end - n.start;
  const lo = i > 0 ? notes[i - 1].end : 0;
  const hi = (i + 1 < notes.length ? notes[i + 1].start : sourceFrames) - dur;
  if (hi < lo) return false;
  const s = clamp(Math.round(newStart), lo, hi);
  if (s === n.start) return false;
  n.start = s;
  n.end = s + dur;
  return true;
}

export function resizeNoteTiming(clip, noteId, side, edgeFrame, sourceFrames, rate = 48000) {
  const notes = clip.tune?.notes;
  if (!notes) return false;
  const i = notes.findIndex(x => x.id === noteId);
  if (i < 0) return false;
  const n = notes[i], srcDur = n.srcEnd - n.srcStart;
  const minDur = Math.max(Math.round(MIN_NOTE_SEC * rate), Math.ceil(srcDur * MIN_STRETCH));
  const maxDur = Math.max(minDur, Math.floor(srcDur * MAX_STRETCH));
  const prevEnd = i > 0 ? notes[i - 1].end : 0;
  const nextStart = i + 1 < notes.length ? notes[i + 1].start : sourceFrames;
  const x = Math.round(edgeFrame);
  if (side === 'left') {
    const lo = Math.max(prevEnd, n.end - maxDur);
    const hi = n.end - minDur;
    if (hi < lo) return false;
    const s = clamp(x, lo, hi);
    if (s === n.start) return false;
    n.start = s;
  } else {
    const lo = n.start + minDur;
    const hi = Math.min(nextStart, n.start + maxDur);
    if (hi < lo) return false;
    const e = clamp(x, lo, hi);
    if (e === n.end) return false;
    n.end = e;
  }
  return true;
}

export function splitClipNote(clip, noteId, outFrame, rate = 48000, track = null) {
  const notes = clip.tune?.notes;
  if (!notes) return false;
  const i = notes.findIndex(x => x.id === noteId);
  if (i < 0) return false;
  const n = notes[i], minLen = Math.round(MIN_NOTE_SEC * rate);
  const cut = Math.round(outFrame);
  if (cut - n.start < minLen || n.end - cut < minLen) return false;
  const ratio = (cut - n.start) / (n.end - n.start);
  const srcCut = Math.round(n.srcStart + ratio * (n.srcEnd - n.srcStart));
  if (srcCut - n.srcStart < minLen || n.srcEnd - srcCut < minLen) return false;

  const pitchOf = (s0, s1) => {
    if (!track) return n.origPitch;
    let l = -1, r = -1;
    for (let k = 0; k < track.count; ++k) {
      if (track.pos[k] >= s0 && l < 0) l = k;
      if (track.pos[k] <= s1) r = k + 1;
    }
    if (l >= 0 && r > l) {
      const c = noteCenter(track, l, r);
      if (c >= 12 && c <= 127) return Math.round(c * 1000) / 1000;
    }
    return n.origPitch;
  };

  let maxNum = 0;
  for (const x of notes) {
    const m = /^n(\d+)$/.exec(x.id);
    if (m) maxNum = Math.max(maxNum, Number(m[1]));
  }
  const left = {id: n.id, srcStart: n.srcStart, srcEnd: srcCut, start: n.start, end: cut, origPitch: pitchOf(n.srcStart, srcCut), shift: n.shift};
  const right = {id: `n${maxNum + 1}`, srcStart: srcCut, srcEnd: n.srcEnd, start: cut, end: n.end, origPitch: pitchOf(srcCut, n.srcEnd), shift: n.shift};
  notes.splice(i, 1, left, right);
  return right;
}

export function mergeClipNotes(clip, noteIdA, noteIdB, track = null) {
  const notes = clip.tune?.notes;
  if (!notes) return false;
  const ia = notes.findIndex(x => x.id === noteIdA);
  const ib = notes.findIndex(x => x.id === noteIdB);
  if (ia < 0 || ib < 0 || Math.abs(ia - ib) !== 1) return false;
  const lo = Math.min(ia, ib), a = notes[lo], b = notes[lo + 1];
  const da = a.srcEnd - a.srcStart, db = b.srcEnd - b.srcStart;
  let origPitch = (a.origPitch * da + b.origPitch * db) / Math.max(1, da + db);
  if (track) {
    let l = -1, r = -1;
    for (let k = 0; k < track.count; ++k) {
      if (track.pos[k] >= a.srcStart && l < 0) l = k;
      if (track.pos[k] <= b.srcEnd) r = k + 1;
    }
    if (l >= 0 && r > l) {
      const c = noteCenter(track, l, r);
      if (c >= 12 && c <= 127) origPitch = c;
    }
  }
  const shift = Math.round(((a.shift * da + b.shift * db) / Math.max(1, da + db)) * 100) / 100;
  const merged = {
    id: a.id,
    srcStart: a.srcStart,
    srcEnd: b.srcEnd,
    start: a.start,
    end: b.end,
    origPitch: Math.round(origPitch * 1000) / 1000,
    shift
  };
  notes.splice(lo, 2, merged);
  return merged;
}

export function resetSingleNote(clip, noteId) {
  const notes = clip.tune?.notes;
  if (!notes) return false;
  const i = notes.findIndex(x => x.id === noteId);
  if (i < 0) return false;
  const n = notes[i];
  const lo = i > 0 ? notes[i - 1].end : 0;
  const hi = i + 1 < notes.length ? notes[i + 1].start : Infinity;
  const start = clamp(n.srcStart, lo, hi);
  const end = clamp(n.srcEnd, start + 1, hi);
  if (Math.abs(n.shift) < 1e-6 && n.start === start && n.end === end) return false;
  n.shift = 0;
  n.start = start;
  n.end = end;
  return true;
}

export function resetAllClipTune(clip) {
  if (!clip.tune) return false;
  delete clip.tune;
  return true;
}
