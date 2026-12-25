// SPDX-License-Identifier: AGPL-3.0-only
// 備用：有些瀏覽器設定不讓 file:// 用麥克風或存草稿，這時用本機伺服器開（只聽 127.0.0.1，不對外）。
// 用法（在 studio/ 執行）：node web-studio/serve.mjs → 開 http://localhost:8765/
import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
const file = fileURLToPath(new URL('dist/index.html', import.meta.url)), port = Number(process.env.PORT ?? 8765);
createServer((req, res) => {
  if (req.url !== '/' && !req.url.startsWith('/?') && !req.url.startsWith('/index.html')) { res.writeHead(404).end(); return; }
  res.writeHead(200, {'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store'}).end(readFileSync(file));
}).listen(port, '127.0.0.1', () => console.log(`http://localhost:${port}/`));
