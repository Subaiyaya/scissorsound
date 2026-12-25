// SPDX-License-Identifier: AGPL-3.0-only
// 把全部東西包成一個 index.html：雙擊能開，丟上 GitHub Pages 也能用。
// 用法：node web/app/build.mjs WASM資料夾 輸出資料夾（WASM 資料夾裡要有 bash web/build.sh 產生的 *-simd.wasm）
import {readFileSync, writeFileSync, mkdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {ORDER} from './tools.mjs';
const here = name => new URL(name, import.meta.url), read = name => readFileSync(here(name), 'utf8').replace(/\r\n/g, '\n');
const [wasmDir, out] = process.argv.slice(2);
const type = {svg: 'image/svg+xml', webp: 'image/webp', png: 'image/png', woff2: 'font/woff2'};
const inline = (dir, name) => `data:${type[name.split('.').pop()]};base64,${readFileSync(here(`${dir}/${name}`)).toString('base64')}`;
const join = files => files.map(read).join('\n').replace(/^import .*\n/gm, '').replace(/^export /gm, '').replace(/^\/\/ SPDX.*\n/gm, '');
const css = (read('torn.css') + read('style.css')).replace(/url\((art|fonts)\/([\w.-]+)\)/g, (_, d, n) => `url(${inline(d, n)})`);
const app = '\n' + join(['tidy.mjs', 'lang.mjs', 'tools.mjs', 'app.mjs']);
const worker = '\n' + join(['../host.mjs', 'tidy.mjs', 'engine.mjs', 'worker.mjs']);
for (const s of [app, worker]) if (/<\/script|<!--/i.test(s)) throw new Error('程式碼不能直接放進網頁');
const escape = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const legal = [read('NOTICE.txt'), read('../../core/push/COPYING.libebur128'), read('../../core/room/LICENSE.nara-wpe'), read('../../core/space/LICENSE.CloudSeed'),
  ...['Anton', 'NotoSansTC', 'NotoSerifTC', 'NotoSansJP', 'NotoSerifJP'].map(n => read(`fonts/OFL-${n}.txt`)), read('../../LICENSE')].map(s => s.trim()).join(`\n\n${'='.repeat(60)}\n\n`);
const hash = createHash('sha256').update(app).digest('base64');
// connect-src 'none'：瀏覽器自己擋掉所有連線，想上傳也傳不出去。麥克風的聲音也只在這一頁裡處理。
const csp = `default-src 'none'; script-src 'sha256-${hash}' 'wasm-unsafe-eval'; worker-src blob:; style-src 'unsafe-inline'; img-src data:; font-src data:; media-src blob:; connect-src 'none'; form-action 'none'; base-uri 'none'`;
// 九款工具各放一個區塊，頁面打開時不解碼，用到哪款才拿出來編譯。
const wasm = Object.fromEntries(ORDER.map(id => [id, readFileSync(`${wasmDir}/${id}-simd.wasm`)]));
const cores = ORDER.map(id => `<script type="text/plain" id="core-${id}">${wasm[id].toString('base64')}</script>`).join('\n');
const arts = ORDER.map(id => `<template id="art-${id}">${inline('art', id + '.svg')}</template>`).join('\n');
const fill = {csp, css, app, worker, cores, arts, legal: escape(legal), demo: readFileSync(here('art/demo.mp3')).toString('base64')};
const html = read('index.src.html').replace(/\{\{(?:art:([\w.-]+)|(\w+))\}\}/g, (_, a, k) => a ? inline('art', a) : fill[k]);
mkdirSync(out, {recursive: true});
writeFileSync(`${out}/index.html`, html);
const size = {html: Buffer.byteLength(html), gzip: gzipSync(html, {level: 9}).length, wasm: Object.fromEntries(ORDER.map(id => [id, {bytes: wasm[id].length, gzip: gzipSync(wasm[id], {level: 9}).length}]))};
writeFileSync(`${wasmDir}/size.json`, JSON.stringify(size, null, 1)); // 放在 WASM 旁邊，不混進要發布的資料夾
console.log(`index.html ${(size.html / 1e6).toFixed(2)} MB，gzip ${(size.gzip / 1e6).toFixed(2)} MB`);
