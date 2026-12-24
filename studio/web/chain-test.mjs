// SPDX-License-Identifier: AGPL-3.0-only
// 網頁實際用的整條鏈，和五款原生版依序接起來比。用法：node web/chain-test.mjs 取樣率
import {readFileSync, appendFileSync} from 'node:fs';
import {cpus} from 'node:os';
import {limit, build, difference, within, store, native} from './native.mjs';
import {voice} from './signal.mjs';
import {Chain, Loudness, SCENES, ORDER, CHUNK, inputGain, match} from './app/engine.mjs';
import {tidy} from './app/tidy.mjs';
import {LANGS} from './app/lang.mjs';

const rate = Number(process.argv[2]), bytes = readFileSync(`${build}/chain.wasm`), bad = [];
const check = (ok, what) => { if (!ok) bad.push(what); };
const measure = x => { const m = new Loudness(rate, x.length); for (let i = 0; i < x[0].length; i += CHUNK) m.add(x.map(v => v.subarray(i, i + CHUNK))); return m; };
async function web(x, scene, change = {}) { // 和背景執行緒同樣的切法
  const chain = await Chain.open(bytes, rate, x.length, scene);
  ORDER.forEach((id, k) => { if (change[id]) { chain.tools[k].set(change[id]); chain.tools[k].prepare(rate, 512, x.length); } });
  const total = x[0].length + chain.latency;
  const y = x.map(v => { const z = new Float32Array(total); z.set(v); return z; });
  const start = performance.now();
  for (let i = 0; i < total; i += CHUNK) chain.run(y.map(v => v.subarray(i, i + CHUNK)));
  return {raw: y, out: y.map(v => v.slice(chain.latency)), ms: performance.now() - start, chain};
}
function reference(x, scene, chain) {
  let y = x.map(v => { const z = new Float32Array(v.length + chain.latency); z.set(v); return z; }), ms = 0;
  ORDER.forEach((id, k) => {
    store(`${build}/tmp/in.f32`, y);
    const r = native(chain.tools[k], id, rate, y.length, {set: SCENES[scene][id]});
    check(r.latency === chain.tools[k].latency, `${id} 延遲不同`);
    y = r.audio; ms += r.ms;
  });
  return {audio: y, ms};
}
const rows = [];
async function compare(label, x, scene, floor = limit.min_effect) {
  const w = await web(x, scene), r = reference(x, scene, w.chain), d = difference(w.raw, r.audio), effect = difference(w.out, x).max;
  const ok = within(d) && effect >= floor;
  check(ok, `${label} ${scene}`);
  rows.push([label, scene, d, effect, ok]);
  return {...w, native: r.ms};
}
const wide = [];
function lag(x, y) {
  let best = -Infinity, at = null;
  for (let k = -64; k <= 64; ++k) {
    let sum = 0;
    for (let i = 1000; i < rate * 4; i += 3) sum += x[0][i] * y[0][i + k];
    if (sum > best) { best = sum; at = k; }
  }
  return at;
}
for (const channels of [1, 2]) {
  const x = voice(rate, channels, 10), before = measure(x);
  x.forEach(v => tidy(v, inputGain(before.value)));
  for (const scene of Object.keys(SCENES)) {
    const {out} = await compare(`${channels} 聲道`, x, scene);
    // 切換前後要一樣大聲，而且都不破音。
    const a = measure(x), b = measure(out), g = match(a, b), gap = a.value + 20 * Math.log10(g[0]) - b.value - 20 * Math.log10(g[1]);
    check(Math.abs(gap) < 1e-9 && a.peak * g[0] <= .9 && b.peak * g[1] <= .9, `${channels} 聲道 ${scene} 音量沒對齊`);
    check(b.peak <= 10 ** (-1 / 20) + 1e-6, `${scene} 超過 -1 dBFS`);
    // 用互相關找前後時間差。等化器會改變相位，讓最高點飄幾個樣本，那是音色不是延遲，
    // 所以關掉等化器再量一次，必須正好是 0。含等化器的數字照實列出，超過 0.2 毫秒就算不過。
    wide.push(lag(x, out));
    check(Math.abs(wide.at(-1)) <= rate * .0002, `${scene} 含等化器前後差 ${wide.at(-1)} 個樣本`);
    const plain = lag(x, (await web(x, scene, {eq: {bypass: 1}})).out);
    check(plain === 0, `${scene} 延遲沒補準，差 ${plain} 個樣本`);
  }
}
{ // 全部旁通時必須一個位元都不差，證明延遲補得剛剛好
  const x = voice(rate, 2, 5), chain = await Chain.open(bytes, rate, 2, 'auto');
  for (const t of chain.tools) { t.set({bypass: 1}); t.prepare(rate, 512, 2); }
  const y = x.map(v => { const z = new Float32Array(v.length + chain.latency); z.set(v); return z; });
  chain.run(y);
  check(chain.latency > 0 && y.every((v, c) => x[c].every((s, i) => s === v[i + chain.latency])), '旁通後和原音沒有對齊');
}
for (const channels of [1, 2]) { // 靜音和壞掉的樣本
  await compare(`${channels} 聲道靜音`, voice(rate, channels, 2).map(v => v.fill(0)), 'auto', 0);
  const dirty = voice(rate, channels, 3);
  dirty.forEach(v => { v[5000] = NaN; v[9000] = Infinity; v[9001] = -Infinity; v.fill(NaN, 20000, 20100); });
  await compare(`${channels} 聲道 NaN 未清`, dirty.map(v => v.slice()), 'uneven', 0);
  dirty.forEach(v => tidy(v));
  check(dirty.every(v => v.every(Number.isFinite)), 'NaN 沒清乾淨');
  await compare(`${channels} 聲道 NaN 已清`, dirty, 'uneven');
}
{ // 響度計：997 Hz 滿刻度正弦，單聲道標準答案是 -3.01 LUFS
  const s = Float32Array.from({length: rate * 5}, (_, i) => Math.sin(2 * Math.PI * 997 * i / rate));
  check(Math.abs(measure([s]).value + 3.01) < .05, `響度計 ${measure([s]).value}`);
  check(measure([s.fill(0)]).value === -Infinity, '靜音響度');
}
// 每種語言的項目都要齊，字型也要包含每個字。
const shape = v => typeof v === 'string' ? 0 : Array.isArray(v) ? 'list' : Object.fromEntries(Object.keys(v).sort().map(k => [k, shape(v[k])]));
const cover = JSON.parse(readFileSync(new URL('app/fonts/coverage.json', import.meta.url)));
const fonts = {'zh-TW': ['sans', 'serif'], en: ['sans', 'poster'], ja: ['sans-jp', 'serif-jp']};
const letters = v => typeof v === 'string' ? v : Object.values(v).map(letters).join('');
for (const [id, table] of Object.entries(LANGS)) {
  check(JSON.stringify(shape(table)) === JSON.stringify(shape(LANGS['zh-TW'])), `${id} 少了項目`);
  for (const f of fonts[id] ?? []) {
    const {name, ...rest} = table, missing = [...new Set(letters(rest))].filter(c => !cover[f].includes(c));
    check(fonts[id] && !missing.length, `${id} 的 ${f} 缺字 ${missing.join('')}`);
  }
}
const x = voice(rate, 2, 240), long = await compare('4 分鐘立體聲', x, 'auto');
const e = v => v ? v.toExponential(2) : '0';
const md = `## 整條鏈 ${rate} Hz\n\n${rows.length} 組，最大差 ${e(Math.max(...rows.map(r => r[2].max)))}，不過 ${rows.filter(r => !r[4]).length} 組。含等化器的相位偏移（樣本）${[...new Set(wide)].join('、')}。\n4 分鐘立體聲：WASM ${(long.ms / 1000).toFixed(2)} 秒，原生 ${(long.native / 1000).toFixed(2)} 秒，${cpus()[0].model}。\n${bad.map(b => `- 不過：${b}`).join('\n')}\n`;
console.log(md);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
process.exitCode = bad.length ? 1 : 0;
