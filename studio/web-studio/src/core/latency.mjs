// SPDX-License-Identifier: AGPL-3.0-only
// 錄音延遲：喇叭放出去到麥克風收回來要多久。量測時放四聲短雜訊，錄回來做互相關找最像的位移。
// 也負責把錄好的聲音擺回時間軸正確的位置。

// 固定種子的雜訊，每次一樣，測試可以重現。
export function probe(rate) {
  const len = Math.round(rate * .04), gap = Math.round(rate * .5), out = new Float32Array(gap * 4 + rate);
  let s = 12345;
  const noise = () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 2147483648 - 1; };
  // 四聲各不相同，互相關才不會在相隔半秒的地方冒出假的峰。
  for (let k = 0; k < 4; ++k) out.set(Float32Array.from({length: len}, (_, i) => .5 * noise() * Math.sin(Math.PI * i / len)), gap * (k + .5) | 0);
  return out;
}

function fft(re, im, inverse) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; ++i) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = (inverse ? 2 : -2) * Math.PI / len, wr = Math.cos(a), wi = Math.sin(a);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let j = 0; j < len / 2; ++j) {
        const p = i + j, q = p + len / 2, tr = re[q] * cr - im[q] * ci, ti = re[q] * ci + im[q] * cr;
        re[q] = re[p] - tr; im[q] = im[p] - ti; re[p] += tr; im[p] += ti;
        const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
}

// played：放出去的聲音；heard：同一時刻開始錄到的聲音。回傳延遲樣本數與把握度（最高峰比第二高峰，越大越確定）。
export function detect(played, heard, rate, maxMs = 800) {
  let n = 1;
  while (n < played.length + heard.length) n <<= 1;
  const ar = new Float64Array(n), ai = new Float64Array(n), br = new Float64Array(n), bi = new Float64Array(n);
  ar.set(played); br.set(heard);
  let dc = 0;
  for (const v of heard) dc += v;
  dc /= heard.length;
  for (let i = 0; i < heard.length; ++i) br[i] -= dc;
  fft(ar, ai, false); fft(br, bi, false);
  for (let i = 0; i < n; ++i) { const r = br[i] * ar[i] + bi[i] * ai[i], m = bi[i] * ar[i] - br[i] * ai[i]; br[i] = r; bi[i] = m; }
  fft(br, bi, true);
  const max = Math.min(heard.length - 1, Math.round(rate * maxMs / 1000));
  let best = 0, at = 0;
  for (let k = 0; k <= max; ++k) if (Math.abs(br[k]) > best) { best = Math.abs(br[k]); at = k; }
  const guard = Math.round(rate * .002);
  let second = 0;
  for (let k = 0; k <= max; ++k) if (Math.abs(k - at) > guard && Math.abs(br[k]) > second) second = Math.abs(br[k]);
  return {frames: at, ms: at / rate * 1000, confidence: second ? best / second : Infinity};
}

// 錄音擺回時間軸：播放從時間軸 start 開始，對應聲卡時鐘 ctx0；第一個錄到的樣本在聲卡時鐘 first。
// 喇叭到麥克風要 latency 個樣本，所以真正唱的位置要往前挪。只留 from（按下錄音的位置）之後的部分。
export function placeTake({start, ctx0, first, latency, from, frames}) {
  const at = start + (first - ctx0) - latency;
  const skip = Math.max(0, from - at);
  if (skip >= frames) return null;
  return {at: at + skip, offset: skip, length: frames - skip};
}
