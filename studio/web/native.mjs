// SPDX-License-Identifier: AGPL-3.0-only
// 原生對照組的呼叫方式與比對標準，兩支測試共用。
import {readFileSync, writeFileSync, mkdirSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {voice} from './signal.mjs';
export const limit = JSON.parse(readFileSync(new URL('tolerance.json', import.meta.url)));
export const build = 'build-web', block = 512;
// 每個行程用自己的暫存資料夾，平行跑的測試才不會互相蓋掉對照檔。
export const scratch = `${build}/tmp/${process.pid}`;
mkdirSync(scratch, {recursive: true});

export function difference(a, b) {
  let max = 0, sum = 0, bad = 0, n = 0;
  for (let c = 0; c < a.length; ++c) for (let i = 0; i < a[c].length; ++i, ++n) {
    const x = a[c][i], y = b[c][i], d = Math.abs(x - y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) ++bad;
    else { max = Math.max(max, d); sum += d * d; }
  }
  return {max, rms: 10 * Math.log10(sum / n || 1e-40), bad};
}
export const within = d => d.max <= limit.max_abs && d.rms <= limit.max_rms_dbfs && d.bad <= limit.nonfinite;

// 先確認比對程式抓得到錯：只改一個樣本 2e-6 就必須判定失敗。
{
  const a = voice(48000, 1, 1), b = [a[0].slice()];
  if (!within(difference(a, b))) throw new Error('比對程式誤判相同訊號');
  b[0][30000] += 2e-6;
  if (within(difference(a, b))) throw new Error('比對程式抓不到差異');
}

export function store(name, x) {
  const all = new Float32Array(x.length * x[0].length);
  x.forEach((v, c) => all.set(v, c * v.length));
  writeFileSync(name, all);
}
function fetchRaw(name, channels) {
  const b = readFileSync(name), all = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
  const n = all.length / channels;
  return Array.from({length: channels}, (_, c) => all.subarray(c * n, (c + 1) * n));
}
export function native(tool, id, rate, channels, setup) {
  const flags = (values, mark) => Object.entries(values ?? {}).map(([k, v]) => `${mark}${tool.index(k)}=${v}`);
  const out = `${scratch}/out.f32`;
  const info = JSON.parse(execFileSync(`${build}/render`, [id, rate, channels, block, `${scratch}/in.f32`, out,
    ...flags(setup.set, ''), ...flags(setup.mid, '@')].map(String)));
  return {...info, audio: fetchRaw(out, channels)};
}
