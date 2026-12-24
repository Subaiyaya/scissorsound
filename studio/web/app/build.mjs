// SPDX-License-Identifier: AGPL-3.0-only
// 把全部東西包成一個 index.html：雙擊能開，丟上 GitHub Pages 也能用。
// 用法：node web/app/build.mjs chain.wasm 輸出資料夾
import {readFileSync, writeFileSync, mkdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
const here = name => new URL(name, import.meta.url), read = name => readFileSync(here(name), 'utf8').replace(/\r\n/g, '\n');
const [wasm, out] = process.argv.slice(2);
const type = {svg: 'image/svg+xml', webp: 'image/webp', png: 'image/png', woff2: 'font/woff2'};
const inline = (dir, name) => `data:${type[name.split('.').pop()]};base64,${readFileSync(here(`${dir}/${name}`)).toString('base64')}`;
const join = files => files.map(read).join('\n').replace(/^import .*\n/gm, '').replace(/^export /gm, '').replace(/^\/\/ SPDX.*\n/gm, '');
const css = (read('torn.css') + read('style.css')).replace(/url\((art|fonts)\/([\w.-]+)\)/g, (_, d, n) => `url(${inline(d, n)})`);
const app = '\n' + join(['tidy.mjs', 'lang.mjs', 'app.mjs']);
const worker = '\n' + join(['../host.mjs', 'tidy.mjs', 'engine.mjs', 'worker.mjs']);
for (const s of [app, worker]) if (/<\/script|<!--/i.test(s)) throw new Error('程式碼不能直接放進網頁');
const escape = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const legal = [read('NOTICE.txt'), read('../../core/push/COPYING.libebur128'), ...['Anton', 'NotoSansTC', 'NotoSerifTC', 'NotoSansJP', 'NotoSerifJP'].map(n => read(`fonts/OFL-${n}.txt`)), read('../../LICENSE')].map(s => s.trim()).join(`\n\n${'='.repeat(60)}\n\n`);
const hash = createHash('sha256').update(app).digest('base64');
// connect-src 'none'：瀏覽器自己擋掉所有連線，想上傳也傳不出去。
const csp = `default-src 'none'; script-src 'sha256-${hash}' 'wasm-unsafe-eval'; worker-src blob:; style-src 'unsafe-inline'; img-src data:; font-src data:; media-src blob:; connect-src 'none'; form-action 'none'; base-uri 'none'`;
const fill = {csp, css, app, worker, legal: escape(legal), wasm: readFileSync(wasm).toString('base64'), demo: readFileSync(here('art/demo.mp3')).toString('base64')};
const html = read('index.src.html').replace(/\{\{(?:art:([\w.-]+)|(\w+))\}\}/g, (_, a, k) => a ? inline('art', a) : fill[k]);
mkdirSync(out, {recursive: true});
writeFileSync(`${out}/index.html`, html);
console.log(`index.html ${(Buffer.byteLength(html) / 1e6).toFixed(2)} MB`);
