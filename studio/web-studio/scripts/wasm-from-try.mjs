// SPDX-License-Identifier: AGPL-3.0-only
// 沒有 Emscripten 時的替代：從已發布的 try/index.html 取出九款 -simd.wasm（同一份 studio/core 編出），
// 放進 build-web/，之後一定要跑 web/chain-test.mjs 和原生版逐樣本比對才算數。
// 用法（在 studio/ 執行）：node web-studio/scripts/wasm-from-try.mjs ../try/index.html build-web
import {readFileSync, writeFileSync, mkdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
const [html, out = 'build-web'] = process.argv.slice(2);
const text = readFileSync(html, 'utf8');
mkdirSync(out, {recursive: true});
let n = 0;
for (const [, id, b64] of text.matchAll(/<script type="text\/plain" id="core-(\w+)">([A-Za-z0-9+/=]+)<\/script>/g)) {
  const bytes = Buffer.from(b64, 'base64');
  if (!WebAssembly.validate(bytes)) throw new Error(`${id} 不是有效的 WASM`);
  writeFileSync(`${out}/${id}-simd.wasm`, bytes);
  console.log(id, bytes.length, createHash('sha256').update(bytes).digest('hex').slice(0, 12));
  ++n;
}
if (n !== 9) throw new Error(`只找到 ${n} 款`);
