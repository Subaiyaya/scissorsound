// SPDX-License-Identifier: AGPL-3.0-only
// 網頁實際用的整條鏈（每款一個 -simd 模組），和原生版依序接起來比。用法：node web/chain-test.mjs 取樣率
import {readFileSync, appendFileSync, writeFileSync, statSync} from 'node:fs';
import {gzipSync} from 'node:zlib';
import {cpus} from 'node:os';
import {limit, build, difference, within, store, native, scratch} from './native.mjs';
import {voice} from './signal.mjs';
import {Chain, Loudness, CHUNK, LIMIT, inputGain, match} from './app/engine.mjs';
import {TOOLS, ORDER, PRESETS, preset, slots, defaults} from './app/tools.mjs';
import {tidy} from './app/tidy.mjs';
import {LANGS} from './app/lang.mjs';

const rate = Number(process.argv[2]), bad = [];
const modules = Object.fromEntries(ORDER.map(id => [id, readFileSync(`${build}/${id}-simd.wasm`)]));
const check = (ok, what) => { if (!ok) bad.push(what); };
const measure = x => { const m = new Loudness(rate, x.length); for (let i = 0; i < x[0].length; i += CHUNK) m.add(x.map(v => v.subarray(i, i + CHUNK))); return m; };
async function web(x, list) { // 和背景執行緒同樣的切法
  const chain = await Chain.open(modules, rate, x.length, list);
  const total = x[0].length + chain.latency;
  const y = x.map(v => { const z = new Float32Array(total); z.set(v); return z; });
  const start = performance.now();
  for (let i = 0; i < total; i += CHUNK) chain.run(y.map(v => v.subarray(i, Math.min(total, i + CHUNK))));
  return {raw: y, out: y.map(v => v.slice(chain.latency)), ms: performance.now() - start, chain};
}
function reference(x, list, chain) {
  let y = x.map(v => { const z = new Float32Array(v.length + chain.latency); z.set(v); return z; }), ms = 0;
  list.forEach(({id, set}, k) => {
    store(`${scratch}/in.f32`, y);
    const r = native(chain.tools[k], id, rate, y.length, {set});
    check(r.latency === chain.tools[k].latency, `${id} 延遲不同`);
    y = r.audio; ms += r.ms;
  });
  return {audio: y, ms};
}
const rows = [];
async function compare(label, x, list, floor = limit.min_effect) {
  const w = await web(x, list), r = reference(x, list, w.chain), d = difference(w.raw, r.audio), effect = difference(w.out, x).max;
  const ok = within(d) && effect >= floor;
  check(ok, `${label} 不過 ${JSON.stringify(d)} 效果 ${effect}`);
  rows.push([label, d, effect, ok]);
  const result = {...w, native: r.ms, tools: w.chain.tools.map(t => ({id: t.id, ms: t.ms, latency: t.latency}))};
  w.chain.close();
  return result;
}

// 1. 網頁露出的參數範圍和預設值，必須和核心內建的表一模一樣。
for (const id of ORDER) {
  const chain = await Chain.open(modules, rate, 1, [{id, set: {}}]), table = chain.tools[0].params;
  for (const p of TOOLS[id].params) {
    const row = table.find(r => r[0] === p.id);
    check(row && [p.min, p.max, p.def, p.step].every((v, k) => Math.fround(v) === row[k + 1]), `${id}.${p.id} 參數表不同 ${row} / ${JSON.stringify(p)}`);
  }
  check(Object.entries(defaults(id)).every(([k, v]) => Math.fround(v) === table.find(r => r[0] === k)[3]), `${id} 預設值不同`);
  chain.close();
}

// 2. 每個情境，單聲道和立體聲。
for (const channels of [1, 2]) {
  const x = voice(rate, channels, 10), before = measure(x);
  x.forEach(v => tidy(v, inputGain(before.value)));
  for (const name of Object.keys(PRESETS)) {
    const {out} = await compare(`${channels} 聲道 ${name}`, x, slots(preset(name)));
    const a = measure(x), b = measure(out), g = match(a, b), gap = a.value + 20 * Math.log10(g[0]) - b.value - 20 * Math.log10(g[1]);
    check(Math.abs(gap) < 1e-9 && a.peak * g[0] <= .9 && b.peak * g[1] <= .9, `${channels} 聲道 ${name} 音量沒對齊`);
    check(b.peak <= 10 ** (-1 / 20) + 1e-6, `${name} 超過 -1 dBFS`);
  }
}

// 3. 九款全開、自己排的順序、每款都不是預設值，中途不改參數。
const shuffled = ['push', 'space', 'magnet', 'eq', 'click', 'glue', 'room', 'ess', 'ride'];
const custom = shuffled.map(id => ({id, set: {...defaults(id), ...Object.values(PRESETS).map(p => p.set[id]).find(Boolean)}}));
custom.find(s => s.id === 'magnet').set = {...defaults('magnet'), root: 7, scale: 1, speed: 5, shift: 1, pitch: 3, formant: -1.5, shiftmix: 60};
for (const channels of [1, 2]) await compare(`${channels} 聲道 九款亂序`, voice(rate, channels, 8), custom);

// 4. 九款全開但全部旁通，必須只剩延遲、一個位元都不差，證明延遲補得剛剛好。
{
  const x = voice(rate, 2, 5), all = ORDER.map(id => ({id, set: {...defaults(id), bypass: 1}}));
  const {out, chain} = await web(x, all);
  check(chain.latency > 0 && out.every((v, c) => x[c].every((s, i) => s === v[i])), `九款旁通後和原音沒有對齊（延遲 ${chain.latency}）`);
  chain.close();
}

// 5. 靜音和壞掉的樣本。
for (const channels of [1, 2]) {
  await compare(`${channels} 聲道靜音`, voice(rate, channels, 2).map(v => v.fill(0)), slots(preset('auto')), 0);
  const dirty = voice(rate, channels, 3);
  dirty.forEach(v => { v[5000] = NaN; v[9000] = Infinity; v[9001] = -Infinity; v.fill(NaN, 20000, 20100); });
  dirty.forEach(v => tidy(v));
  check(dirty.every(v => v.every(Number.isFinite)), 'NaN 沒清乾淨');
  await compare(`${channels} 聲道 NaN 已清`, dirty, ORDER.map(id => ({id, set: defaults(id)})));
}

// 6. 響度計：997 Hz 滿刻度正弦，單聲道標準答案是 -3.01 LUFS。
{
  const s = Float32Array.from({length: rate * 5}, (_, i) => Math.sin(2 * Math.PI * 997 * i / rate));
  check(Math.abs(measure([s]).value + 3.01) < .05, `響度計 ${measure([s]).value}`);
  check(measure([s.fill(0)]).value === -Infinity, '靜音響度');
}

// 7. 每種語言的項目都要齊，字型也要包含每個字。
const shape = v => typeof v === 'string' ? 0 : Array.isArray(v) ? v.map(shape) : Object.fromEntries(Object.keys(v).sort().map(k => [k, shape(v[k])]));
const cover = JSON.parse(readFileSync(new URL('app/fonts/coverage.json', import.meta.url)));
const fonts = {'zh-TW': ['sans', 'serif'], en: ['sans', 'poster'], ja: ['sans-jp', 'serif-jp']};
const letters = v => typeof v === 'string' ? v : Object.values(v).map(letters).join('');
for (const [id, table] of Object.entries(LANGS)) {
  check(JSON.stringify(shape(table)) === JSON.stringify(shape(LANGS['zh-TW'])), `${id} 少了項目`);
  for (const f of fonts[id] ?? []) {
    const {name, ...rest} = table, missing = [...new Set(letters(rest))].filter(c => !cover[f].includes(c));
    check(!missing.length, `${id} 的 ${f} 缺字 ${missing.join('')}`);
  }
}

// 8. 30 秒立體聲、九款全開：每款各花多少時間、檔案多大。
const x = voice(rate, 2, LIMIT), full = await compare('30 秒立體聲九款', x, ORDER.map(id => ({id, set: defaults(id)})));
const sizes = ORDER.map(id => { const b = readFileSync(`${build}/${id}-simd.wasm`); return {id, bytes: statSync(`${build}/${id}-simd.wasm`).size, gzip: gzipSync(b, {level: 9}).length}; });
const e = v => v ? v.toExponential(2) : '0';
let md = `## 整條鏈 ${rate} Hz\n\n${rows.length} 組，最大差 ${e(Math.max(...rows.map(r => r[1].max)))}，不過 ${rows.filter(r => !r[3]).length} 組。\n`;
md += `30 秒立體聲九款：WASM ${(full.ms / 1000).toFixed(2)} 秒，原生 ${(full.native / 1000).toFixed(2)} 秒，${cpus()[0].model}。\n\n| 工具 | 檔案 KB | gzip KB | 30 秒立體聲 毫秒 | 延遲 樣本 |\n|---|--:|--:|--:|--:|\n`;
for (const s of sizes) { const t = full.tools.find(v => v.id === s.id); md += `| ${s.id} | ${(s.bytes / 1024).toFixed(1)} | ${(s.gzip / 1024).toFixed(1)} | ${t.ms.toFixed(0)} | ${t.latency} |\n`; }
md += `\n${bad.map(b => `- 不過：${b}`).join('\n')}\n`;
console.log(md);
writeFileSync(`${build}/chain-${rate}.json`, JSON.stringify({rate, cpu: cpus()[0].model, rows: rows.map(([label, d, effect, ok]) => ({label, ...d, effect, ok})), sizes, full: {ms: full.ms, native: full.native, tools: full.tools}, bad}, null, 1));
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
process.exitCode = bad.length ? 1 : 0;
