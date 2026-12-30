// SPDX-License-Identifier: AGPL-3.0-only
// 把錄音室包成一個 index.html：雙擊或用 localhost 開都能用，不連網。
// 用法（在 studio/ 執行）：node web-studio/build.mjs build-web web-studio/dist
// 每個模組包在自己的函式裡（名字不會互撞），import/export 換成物件存取；不做壓縮，原始碼完整留在檔案裡（AGPL）。
import {readFileSync, writeFileSync, mkdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {dirname, resolve, relative} from 'node:path';
import {ORDER} from '../web/app/tools.mjs';

const here = dirname(fileURLToPath(import.meta.url)), studio = resolve(here, '..');
const read = p => readFileSync(p, 'utf8').replace(/\r\n/g, '\n');

export function bundle(entry) {
  const order = [], seen = new Set();
  const visit = file => {
    if (seen.has(file)) return;
    seen.add(file);
    const src = read(file);
    for (const m of src.matchAll(/^import\s+(?:\{[^}]*\}|\*\s+as\s+\w+)\s+from\s+'([^']+)';?$/gm)) visit(resolve(dirname(file), m[1].split('?')[0]));
    order.push(file);
  };
  visit(resolve(entry));
  const name = f => relative(studio, f).replace(/\\/g, '/');
  const parts = order.map(file => {
    let src = read(file);
    const names = [];
    src = src.replace(/^import\s+(\{[^}]*\}|\*\s+as\s+(\w+))\s+from\s+'([^']+)';?$/gm, (_, what, star, path) => {
      const key = name(resolve(dirname(file), path));
      if (star) return `const ${star} = __m[${JSON.stringify(key)}];`;
      return `const ${what.replace(/\s+as\s+/g, ': ')} = __m[${JSON.stringify(key)}];`;
    });
    src = src.replace(/^export\s+((?:async\s+)?function\*?|class|const|let)\s+(\w+)(.*)$/gm, (_, kind, first, rest) => {
      names.push(first);
      if (kind === 'const' || kind === 'let') {
        // 同一行宣告好幾個：export const A = 1, B = 2;（只看最外層的逗號）
        let depth = 0, cur = '';
        for (const ch of rest) {
          if ('([{'.includes(ch)) ++depth; else if (')]}'.includes(ch)) --depth;
          if (ch === ',' && depth === 0) { const m = cur.match(/^\s*(\w+)\s*=/); if (m && cur !== rest) names.push(m[1]); cur = ''; continue; }
          cur += ch;
        }
        const m = cur.match(/^\s*(\w+)\s*=/);
        if (m && cur.trim() !== rest.trim()) names.push(m[1]);
      }
      return `${kind} ${first}${rest}`;
    });
    if (/^\s*(import|export)\s/m.test(src)) throw new Error(`${name(file)} 有打包程式看不懂的 import/export`);
    return `__m[${JSON.stringify(name(file))}] = (() => {\n${src}\nreturn {${[...new Set(names)].join(', ')}};\n})();`;
  });
  return `'use strict';\nconst __m = {};\n${parts.join('\n')}\n`;
}

const mime = {svg: 'image/svg+xml', png: 'image/png', woff2: 'font/woff2'};
const art = n => `data:${mime[n.split('.').pop()]};base64,${readFileSync(resolve(studio, 'web/app/art', n)).toString('base64')}`;
const font = n => `data:font/woff2;base64,${readFileSync(resolve(studio, 'web/app/fonts', n)).toString('base64')}`;

export function build(wasmDir = 'build-web') {
  const app = bundle(resolve(here, 'src/main.mjs'));
  const worker = bundle(resolve(here, 'src/audio/render.worker.mjs'));
  const mixer = bundle(resolve(here, 'src/audio/mixer.worklet.mjs'));
  const recorder = bundle(resolve(here, 'src/audio/recorder.worklet.mjs'));
  for (const s of [app, worker, mixer, recorder]) if (/<\/script|<!--/i.test(s)) throw new Error('程式碼不能直接放進網頁');
  const css = read(resolve(here, 'src/ui/style.css')) + read(resolve(here, 'src/ui/studio.css')) + read(resolve(here, 'src/ui/mobile.css'));
  const cssDone = css.replace(/url\((art|fonts)\/([\w.-]+)\)/g, (_, d, n) => `url(${d === 'art' ? art(n) : font(n)})`);
  const hash = createHash('sha256').update(app).digest('base64');
  // connect-src 'none'：瀏覽器自己擋掉所有連線，想上傳也傳不出去。blob: 只給自己產生的背景程式與 AudioWorklet。
  const csp = `default-src 'none'; script-src 'sha256-${hash}' blob: 'wasm-unsafe-eval'; worker-src blob:; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src blob:; connect-src 'none'; form-action 'none'; base-uri 'none'`;
  const wasm = Object.fromEntries(ORDER.map(id => [id, readFileSync(resolve(wasmDir, `${id}-simd.wasm`))]));
  const cores = ORDER.map(id => `<script type="text/plain" id="core-${id}">${wasm[id].toString('base64')}</script>`).join('\n');
  const arts = ORDER.map(id => `<script type="text/plain" id="art-${id}">${art(id + '.svg')}</script>`).join('\n');
  const escape = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const legalFiles = ['web/app/NOTICE.txt', 'core/push/COPYING.libebur128', 'core/room/LICENSE.nara-wpe', 'core/space/LICENSE.CloudSeed', 'web/app/fonts/OFL-Anton.txt', 'web/app/fonts/OFL-NotoSansTC.txt', 'LICENSE'];
  const legal = ['ScissorSound 翻唱錄音室：AGPL-3.0-only。完整原始碼就在這個檔案裡（沒有壓縮），C++ 核心在 studio/core。', ...legalFiles.map(f => read(resolve(studio, f)).trim())].join(`\n\n${'='.repeat(60)}\n\n`);
  const fill = {csp, css: cssDone, app, worker, mixer, recorder, cores, arts, voice: readFileSync(resolve(studio, 'web/app/art/demo.mp3')).toString('base64'), legal: escape(legal)};
  const html = read(resolve(here, 'src/ui/index.src.html')).replace(/\{\{(?:art:([\w.-]+)|(\w+))\}\}/g, (_, a, k) => a ? art(a) : fill[k]);
  return {html, app, worker, mixer, recorder};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [wasmDir = 'build-web', out = 'web-studio/dist'] = process.argv.slice(2);
  const {html} = build(wasmDir);
  mkdirSync(out, {recursive: true});
  writeFileSync(resolve(out, 'index.html'), html);
  console.log(`index.html ${(html.length / 1e6).toFixed(2)} MB，gzip ${(gzipSync(html, {level: 9}).length / 1e6).toFixed(2)} MB`);
}
