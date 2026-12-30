// SPDX-License-Identifier: AGPL-3.0-only
// 瀏覽器測試共用：一次只開一個無頭瀏覽器、全程靜音、用假的麥克風裝置，不碰真的麥克風。
// 要 Playwright：npm i --no-save playwright（或設 PW=其他專案的 node_modules/playwright 路徑）；瀏覽器用本機 Edge（EDGE=路徑可改）。
import {createRequire} from 'node:module';
import {existsSync, writeFileSync, readFileSync, unlinkSync} from 'node:fs';
import {execSync} from 'node:child_process';
const require = createRequire(import.meta.url);
const pw = require(process.env.PW ?? 'playwright');
const EDGE = process.env.EDGE ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const LOCK = process.env.BROWSER_LOCK ?? 'browser.lock'; // 同一台機器上一次只開一個測試瀏覽器
export async function launch() {
  if (existsSync(LOCK)) throw new Error(`browser.lock 被占用：${readFileSync(LOCK, 'utf8')}`);
  writeFileSync(LOCK, String(process.pid));
  // ENGINE=webkit：改用 Playwright 的 WebKit（WEBKIT=執行檔路徑），比較接近 iPhone 的 Safari。
  const browser = process.env.ENGINE === 'webkit' ? await pw.webkit.launch({headless: true, ...(process.env.WEBKIT ? {executablePath: process.env.WEBKIT} : {})}) : await pw.chromium.launch({executablePath: EDGE, headless: true,
    args: ['--mute-audio', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--allow-file-access-from-files']});
  const close = browser.close.bind(browser);
  // 看門狗：系統記憶體到 74.5% 就立刻關掉瀏覽器（規矩是不能超過 75%）。
  const dog = setInterval(() => {
    let used = 0;
    try { used = Number(execSync('powershell -NoProfile -c "$o=Get-CimInstance Win32_OperatingSystem; [math]::Round(100-($o.FreePhysicalMemory/$o.TotalVisibleMemorySize*100),1)"').toString().trim()); } catch {}
    if (used >= Number(process.env.WATCHDOG ?? 74.5)) { console.log(`看門狗：系統記憶體 ${used}%，關掉瀏覽器`); browser.memoryAbort = used; browser.close().catch(() => {}); }
  }, 2000);
  browser.close = async () => { clearInterval(dog); await close(); try { unlinkSync(LOCK); } catch {} };
  process.on('exit', () => { try { if (readFileSync(LOCK, 'utf8') === String(process.pid)) unlinkSync(LOCK); } catch {} });
  return browser;
}
