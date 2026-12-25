// SPDX-License-Identifier: AGPL-3.0-only
import {readFileSync, writeFileSync, appendFileSync, statSync} from 'node:fs';
import {gzipSync} from 'node:zlib';
import {cpus} from 'node:os';
import {load, Tool} from './host.mjs';
import {voice} from './signal.mjs';
import {limit, build, block, difference, within, store, native, scratch} from './native.mjs';

const json = name => JSON.parse(readFileSync(new URL(name, import.meta.url)));
const cases = json('cases.json');
const wanted = process.argv.slice(2);
if (!wanted.length) throw new Error('請指定核心');
const song = 240;

const rows = [], speeds = [], sizes = [];
// 名稱帶 -simd 的是同一核心的向量加速版，套同一組設定和標準。
for (const label of wanted) {
  const id = label.split('-')[0], setups = cases[id];
  const file = `${build}/${label}.wasm`, bytes = readFileSync(file);
  sizes.push({id: label, bytes: statSync(file).size, gzip: gzipSync(bytes, {level: 9}).length});
  const check = async (rate, channels, seconds, name, repeats = 1, budget = 25000) => {
    const setup = setups[name], input = voice(rate, channels, seconds);
    store(`${scratch}/in.f32`, input);
    const times = [];
    let audio, tool;
    // 太慢的核心跑滿 25 秒就不再重複。
    for (let k = 0; k < repeats && times.reduce((a, b) => a + b, 0) < budget; ++k) {
      tool?.close();
      tool = new Tool(await load(bytes), id);
      tool.set(setup.set);
      tool.prepare(rate, block, channels);
      audio = input.map(v => v.slice());
      const start = performance.now();
      tool.run(audio, () => tool.set(setup.mid));
      times.push(performance.now() - start);
    }
    const ref = native(tool, id, rate, channels, setup), d = difference(audio, ref.audio);
    let effect = 0;
    for (let c = 0; c < channels; ++c) for (let i = tool.latency; i < audio[c].length; ++i)
      effect = Math.max(effect, Math.abs(audio[c][i] - input[c][i - tool.latency]));
    const same = JSON.stringify(tool.params) === JSON.stringify(ref.params.map(p => p.map(v => typeof v === 'number' ? Math.fround(v) : v)));
    const ok = within(d) && Math.abs(tool.latency - ref.latency) <= limit.latency_diff && same && effect >= limit.min_effect;
    rows.push({id: label, name, rate, channels, seconds, ...d, latency: tool.latency, nativeLatency: ref.latency, params: same, effect, ok});
    tool.close();
    return {times, native: ref.ms};
  };
  for (const name of Object.keys(setups)) for (const rate of [44100, 48000]) for (const channels of [1, 2])
    await check(rate, channels, 20, name);
  speeds.push({id: label, ...await check(48000, 2, song, Object.keys(setups)[0], 3)});
}

const e = v => v === 0 ? '0（完全相同）' : v.toExponential(2), median = v => [...v].sort((a, b) => a - b)[v.length >> 1];
let md = `# WASM 與原生版比對：${wanted.join('、')}\n\nNode ${process.version}，${cpus()[0].model}。標準：最大差 ≤ ${limit.max_abs}，有效值 ≤ ${limit.max_rms_dbfs} dBFS。\n\n`;
md += '| 核心 | 組數 | 最大差 | 有效值差 dBFS | 結果 | 檔案 KB | gzip KB | 4 分鐘歌：WASM 秒 | 原生秒 | 即時倍率 | 次數 |\n|---|--:|--:|--:|---|--:|--:|--:|--:|--:|--:|\n';
for (const {id, bytes, gzip} of sizes) {
  const mine = rows.filter(r => r.id === id), s = speeds.find(v => v.id === id), t = median(s.times);
  md += `| ${id} | ${mine.length} | ${e(Math.max(...mine.map(r => r.max)))} | ${(v => v <= -400 ? '無差異' : v.toFixed(1))(Math.max(...mine.map(r => r.rms)))} | ${mine.every(r => r.ok) ? '過' : '**不過**'} | ${(bytes / 1024).toFixed(1)} | ${(gzip / 1024).toFixed(1)} | ${(t / 1000).toFixed(2)} | ${(s.native / 1000).toFixed(2)} | ${(song * 1000 / t).toFixed(0)} | ${s.times.length} |\n`;
}
const failed = rows.filter(r => !r.ok);
if (failed.length) md += `\n## 不過的組別\n\n\`\`\`json\n${failed.map(r => JSON.stringify(r)).join('\n')}\n\`\`\`\n`;
console.log(md);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
writeFileSync(`${build}/report.json`, JSON.stringify({limit, node: process.version, cpu: cpus()[0].model, sizes, speeds, rows}, null, 1));
writeFileSync(`${build}/report.md`, md);
process.exitCode = failed.length ? 1 : 0;
