// SPDX-License-Identifier: AGPL-3.0-only
// 合成的仿人聲測試訊號：抖音、忽大忽小的句子、齒音、彈舌聲、噴麥、殘響尾音、底噪。
export function voice(rate, channels, seconds) {
  const frames = Math.round(rate * seconds), out = Array.from({length: channels}, () => new Float32Array(frames));
  let seed = 20261224, phase = 0, s1 = 0, s2 = 0;
  const noise = () => {
    seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
    return (seed >>> 0) / 2147483648 - 1;
  };
  const notes = [220, 247, 294, 330, 262, 196], levels = [.5, .12, .75, .25, .4];
  // S 聲能量集中在 6.5 kHz 附近，而且和母音錯開，跟真人咬字一樣。
  const r = Math.exp(-Math.PI * 1800 / rate), turn = 2 * r * Math.cos(2 * Math.PI * 6500 / rate);
  const tail = new Float32Array(Math.round(rate * .083));
  for (let i = 0; i < frames; ++i) {
    const t = i / rate, bar = Math.floor(t / .6), u = t / .6 - bar;
    const rest = bar % 8 === 7, level = levels[Math.floor(bar / 2) % levels.length];
    phase += notes[bar % notes.length] * (1 + .012 * Math.sin(2 * Math.PI * 5.4 * t)) / rate;
    phase -= Math.floor(phase);
    let tone = 0;
    for (let k = 1; k <= 12; ++k) tone += Math.sin(2 * Math.PI * k * phase) / (k + .15 * (k - 4) ** 2);
    const w = noise();
    const s = (1 - r) * w + turn * s1 - r * r * s2;
    s2 = s1; s1 = s;
    const env = rest ? 0 : Math.min(1, Math.max(0, u - .16) * 25) * Math.min(1, (1 - u) * 6);
    const hiss = !rest && u < .14 ? Math.sin(Math.PI * u / .14) : 0;
    const pop = !rest && bar % 4 === 2 && u < .06 ? Math.sin(2 * Math.PI * 45 * t) * (1 - u / .06) : 0;
    const click = i % Math.round(rate * .37) < 6 ? .3 * (i % 2 ? -1 : 1) : 0;
    const dry = level * (.42 * env * tone + .9 * hiss * s) + .3 * pop + click * level + .0006 * w;
    const at = i % tail.length, wet = tail[at];
    tail[at] = dry + .45 * wet;
    out[0][i] = .8 * dry + .25 * wet;
    if (channels === 2) out[1][i] = .7 * dry - .3 * wet + .0006 * noise();
  }
  return out;
}
