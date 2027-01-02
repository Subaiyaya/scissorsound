// SPDX-License-Identifier: AGPL-3.0-only
// 混音只有這一份：播放時在 AudioWorklet 裡一小段一小段呼叫，匯出時在背景一大段一大段呼叫，
// 同樣的數字、同樣的順序，所以聽到的就是匯出的（測試逐樣本比對）。
export const CEILING_DB = -0.3, RELEASE_MS = 120;

// 聲像：單聲道軌用等功率（正中間兩邊各 -3 dB），立體聲軌用平衡（正中間不變）。
export function gains(vol, pan, channels) {
  const g = 10 ** (vol / 20);
  if (channels === 1) { const a = (pan + 1) * Math.PI / 4; return [g * Math.cos(a), g * Math.sin(a)]; }
  return [g * Math.min(1, 1 - pan), g * Math.min(1, 1 + pan)];
}

export class Mixer {
  constructor(rate) {
    this.rate = rate;
    this.tracks = new Map();
    this.ceiling = 10 ** (CEILING_DB / 20);
    this.release = Math.exp(-1 / (RELEASE_MS / 1000 * rate));
    this.limiter = true;
    this.reset();
  }
  // data：從時間軸 0 開始、已套好工具鏈的整軌聲音（每聲道一個 Float32Array）。
  setAudio(id, data) {
    const t = this.tracks.get(id) ?? {gL: 0, gR: 0, peak: 0};
    t.data = data;
    t.patch = null; // 正式結果到了，預覽作廢
    this.tracks.set(id, t);
  }
  // 預覽：時間軸 at 起蓋上一小段新算的聲音，頭尾 5 ms 和舊的交叉淡化。匯出永遠不會有這個（匯出等正式結果）。
  setPatch(id, patch) {
    const t = this.tracks.get(id) ?? {gL: 0, gR: 0, peak: 0, data: null};
    t.patch = patch && patch.data[0].length ? {...patch, fade: Math.min(240, patch.data[0].length >> 1)} : null;
    this.tracks.set(id, t);
  }
  remove(id) { this.tracks.delete(id); }
  // list：[{id, vol, pan, mute, solo}]，靜音與獨奏在這裡算成增益，不用重剪；並固定依 list 順序加總，確保重開後浮點逐樣本一致。
  setParams(list, limiter = true) {
    const solo = list.some(t => t.solo && !t.mute);
    const ordered = new Map();
    for (const p of list) {
      const t = this.tracks.get(p.id);
      if (!t) continue;
      const audible = !p.mute && (!solo || p.solo);
      [t.gL, t.gR] = audible ? gains(p.vol, p.pan, t.data?.length ?? 1) : [0, 0];
      ordered.set(p.id, t);
    }
    for (const [id, t] of this.tracks) if (!ordered.has(id)) ordered.set(id, t);
    this.tracks = ordered;
    this.limiter = limiter;
  }
  reset() { this.g = 1; this.acted = 0; this.maxReduction = 0; this.overs = 0; this.peakL = 0; this.peakR = 0; }
  // 寫入時間軸 from 起的 n 個樣本。
  process(L, R, from, n) {
    L.fill(0, 0, n); R.fill(0, 0, n);
    for (const t of this.tracks.values()) {
      t.peak = 0;
      const d = t.data, P = t.patch;
      if ((!d && !P) || (t.gL === 0 && t.gR === 0)) continue;
      const a = d?.[0], b = d?.[d.length - 1], len = a?.length ?? 0;
      let start = Math.max(0, -from), end = Math.min(n, len - from);
      if (P) { start = Math.max(0, Math.min(start, P.at - from)); end = Math.min(n, Math.max(end, P.at + P.data[0].length - from)); }
      let peak = 0;
      for (let i = start; i < end; ++i) {
        const k = from + i;
        let x = k < len ? a[k] : 0, y = k < len ? b[k] : 0;
        if (P) {
          const q = k - P.at, m = P.data[0].length;
          if (q >= 0 && q < m) {
            const w = Math.min(1, (q + .5) / P.fade, (m - q - .5) / P.fade);
            x += w * (P.data[0][q] - x); y += w * (P.data[P.data.length - 1][q] - y);
          }
        }
        const l = x * t.gL, r = y * t.gR;
        L[i] += l; R[i] += r;
        const m = l > r ? (l > -r ? l : -r) : (r > -l ? r : -l);
        if (m > peak) peak = m;
      }
      t.peak = peak;
    }
    // 主輸出安全限幅：混音沒超過 -0.3 dBFS 時增益一直是 1（等於沒開）；超過才瞬間壓、再慢慢放開，並記下次數。
    let g = this.g, pl = 0, pr = 0;
    const c = this.ceiling, rel = this.release;
    for (let i = 0; i < n; ++i) {
      const l = L[i], r = R[i], al = l < 0 ? -l : l, ar = r < 0 ? -r : r, m = al > ar ? al : ar;
      if (this.limiter) {
        g = 1 - (1 - g) * rel;
        if (m * g > c) g = c / m;
        if (g < 1) { ++this.acted; if (1 - g > this.maxReduction) this.maxReduction = 1 - g; }
        L[i] = l * g; R[i] = r * g;
      } else if (m > 1) ++this.overs;
      const ol = L[i] < 0 ? -L[i] : L[i], or = R[i] < 0 ? -R[i] : R[i];
      if (ol > pl) pl = ol; if (or > pr) pr = or;
    }
    this.g = g;
    this.peakL = pl; this.peakR = pr;
  }
}

// 節拍器：只在監聽時加進去，不會進匯出。重拍 1.5 kHz，其他拍 1 kHz，各 30 ms。
export function metronome(L, R, from, n, bpm, rate, perBar, level = .25) {
  const beat = rate * 60 / bpm, len = Math.round(rate * .03);
  const first = Math.floor((from - len) / beat) + 1;
  for (let k = first; k * beat < from + n; ++k) {
    const at = Math.round(k * beat), f = ((k % perBar) + perBar) % perBar === 0 ? 1500 : 1000;
    for (let j = Math.max(0, from - at); j < len && at + j < from + n; ++j) {
      const v = level * Math.sin(2 * Math.PI * f * j / rate) * (1 - j / len) ** 2;
      L[at + j - from] += v; R[at + j - from] += v;
    }
  }
}
