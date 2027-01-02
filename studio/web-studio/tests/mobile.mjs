// SPDX-License-Identifier: AGPL-3.0-only
// 手機版在真的瀏覽器裡從頭用一遍（無頭、靜音、假麥克風）。在 studio/ 執行，先 build 到 web-studio/dist：
//   node web-studio/tests/mobile.mjs            網址可用 URL_BASE 換成正式站；ENGINE=webkit 改用 WebKit（接近 iPhone）
import {resolve} from 'node:path';
import {mkdirSync, readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {launch} from './browser-lib.mjs';
import {voice} from '../../web/signal.mjs';
import {wav24, readWav24} from '../src/core/wav.mjs';
import {MOBILE} from '../src/ui/mobile-strings.mjs';
import {LANGS} from '../../web/app/lang.mjs';

const base = process.env.URL_BASE ?? pathToFileURL(resolve('web-studio/dist/index.html')).href, shots = resolve(process.env.SHOTS ?? 'web-studio/dist/shots');
const kit = process.env.ENGINE === 'webkit', only = process.env.ONLY?.split(',');
mkdirSync(shots, {recursive: true});
let ran = 0, bad = 0;
const check = (ok, what, detail = '') => { ++ran; if (!ok) ++bad; if (!ok || !process.env.QUIET) console.log(`${ok ? '✔' : '✖'} ${what}${detail ? ` — ${detail}` : ''}`); };
const bk = Buffer.from(wav24(voice(48000, 2, 8).map(x => x.map(v => v * .5)), 48000).bytes), dryV = Buffer.from(wav24(voice(48000, 1, 6), 48000).bytes);
const browser = await launch();
const errors = [], nets = [];
async function open(lang, w, h, {init, ua, query = '', scale = 2} = {}) {
  const ctx = await browser.newContext({viewport: {width: w, height: h}, deviceScaleFactor: scale, isMobile: true, hasTouch: true, acceptDownloads: true, ...(ua ? {userAgent: ua} : {})});
  if (init) await ctx.addInitScript(init);
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(`${lang}: ${e.message}`));
  page.on('console', m => { if (m.type() === 'error') errors.push(`${lang}: ${m.text()}`); });
  page.on('request', r => { if (!/^(data|blob|file):/.test(r.url()) && !r.isNavigationRequest()) nets.push(`${r.method()} ${r.url()}`); });
  await page.goto(`${base}?mute&lang=${lang}${query}`);
  await page.waitForFunction(() => window.__studio);
  await page.waitForSelector('#modeDlg[open]');
  await page.tap('#modeDlg [data-mode-pick="simple"]');
  await page.waitForFunction(() => window.__studio?.mob);
  await page.waitForTimeout(250);
  return page;
}
// 版面：不橫向捲、按鈕不重疊、夠大、字沒被切掉、語言沒混到。
const audit = (page, lang) => page.evaluate(lang => {
  const out = [], root = document.querySelector('#mapp'), dlg = root.querySelector('dialog[open]'), scope = dlg ?? root, de = document.documentElement;
  if (de.scrollWidth > de.clientWidth) out.push(`橫向溢出 ${de.scrollWidth}>${de.clientWidth}`);
  const seen = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
  const hit = [...scope.querySelectorAll('button,.m-lang,.m-check,input[type=range]')].filter(e => seen(e) && (dlg || !e.closest('dialog,.m-toast')));
  const label = e => (e.dataset.act ?? e.className) + ':' + (e.textContent ?? '').trim().slice(0, 14);
  for (const e of hit) { const r = e.getBoundingClientRect(); if (r.height < 47.5 || r.width < 47.5) out.push(`太小 ${label(e)} ${r.width.toFixed(0)}x${r.height.toFixed(0)}`); if (e.scrollWidth > e.clientWidth + 1 && e.tagName === 'BUTTON' && !e.matches('.m-tr-name')) out.push(`字超出 ${label(e)}`);
    if (!e.closest('.m-chips,.m-chain,.m-who') && (r.left < -.5 || r.right > de.clientWidth + .5)) out.push(`超出畫面 ${label(e)}`); }
  const zone = e => e.closest('.m-dock,.m-top,.m-main,dialog')?.className;
  for (let i = 0; i < hit.length; ++i) for (let j = i + 1; j < hit.length; ++j) { const a = hit[i], b = hit[j]; if (zone(a) !== zone(b) || a.contains(b) || b.contains(a)) continue; const x = a.getBoundingClientRect(), y = b.getBoundingClientRect(); if (Math.min(x.right, y.right) - Math.max(x.left, y.left) > 1 && Math.min(x.bottom, y.bottom) - Math.max(x.top, y.top) > 1) out.push(`重疊 ${label(a)} × ${label(b)}`); }
  const top = root.querySelector('.m-top').getBoundingClientRect(); if (top.height > 60) out.push(`頂列換行 ${top.height}`);
  for (const e of root.querySelectorAll('.m-top .brand-logo b,.m-lock span,.m-ab button,.m-recbtn span,.m-ms')) if (seen(e)) { const g = document.createRange(); g.selectNodeContents(e); if (new Set([...g.getClientRects()].map(r => Math.round(r.top / 6))).size > 1) out.push(`換行 ${label(e)}`); }
  const text = [...scope.querySelectorAll('*')].filter(e => !e.closest('select') && seen(e) && [...e.childNodes].some(n => n.nodeType === 3 && n.data.trim())).map(e => [...e.childNodes].filter(n => n.nodeType === 3).map(n => n.data).join(' ')).join('\n') + [...scope.querySelectorAll('[aria-label]:not(select)')].map(e => e.getAttribute('aria-label')).join('\n');
  if (/undefined|\{[abc]\}|NaN/.test(text)) out.push('缺字');
  const leak = {en: /[\u3000-\u30ff\u3400-\u9fff\uac00-\ud7af]/, ko: /[\u3040-\u30ff\u3400-\u9fff]/, 'zh-TW': /[\u3041-\u30fa\uac00-\ud7af]/, 'zh-CN': /[\u3041-\u30fa\uac00-\ud7af錄聲軌點開關個這裡說時間後門級續體數變頻齒現從過讓還對嗎]/, ja: /[\uac00-\ud7af錄聲軌點關個這裡]/}[lang], m = leak.exec(text);
  if (m) out.push(`混到別的語言：${text.slice(Math.max(0, m.index - 10), m.index + 10)}`);
  if (lang !== 'en') { const own = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/, odd = text.split('\n').filter(s => /[a-z]{3,} [a-z]{2,}/i.test(s) && !own.test(s)).filter(s => !/^(24-bit WAV.*|Click Zapper|Room Shaver|Pitch Magnet|Volume Babysitter|Tone Barber|Snake Silencer|Vocal Squeezer|Space Inflater|Loudness Bouncer)$/.test(s.trim())); if (odd.length) out.push(`沒翻到：${odd[0]}`); }
  return out;
}, lang);
const good = async (page, lang, what) => { const r = await audit(page, lang); check(!r.length, `${lang} ${page.viewportSize().width} ${what}`, r.join('；')); };
const playing = page => page.waitForFunction(() => window.__studio.ui.playing && window.__studio.ui.pos > 9600, null, {timeout: 30000});
const settled = page => page.waitForFunction(() => { const s = window.__studio; return s.project.tracks.every(t => !s.engine.jobs.has(t.id)); }, null, {timeout: 60000});
const noMic = () => Object.defineProperty(navigator, 'mediaDevices', {value: undefined});
const X_IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Twitter for iPhone/10.70';
const snap = (page, name) => page.screenshot({path: `${shots}/${kit ? 'webkit-' : ''}${name}.png`});
// 匯出後按下載，回傳 WAV 內容
async function save(page) {
  await page.tap('[data-act="export"]');
  await page.waitForSelector('[data-act="download"]', {timeout: 60000});
  const [d] = await Promise.all([page.waitForEvent('download'), page.tap('[data-act="download"]')]);
  return {name: d.suggestedFilename(), raw: new Uint8Array(readFileSync(await d.path()))};
}

// 一種語言：兩種手機尺寸各走一次開場、示範、更多設定、匯出、麥克風不能用
async function layout(lang) {
  for (const [w, h] of [[375, 812], [390, 844]]) {
    const M = MOBILE[lang], page = await open(lang, w, h);
    await good(page, lang, '開場'); await snap(page, `${lang}-${w}-home`);
    await page.tap('[data-act="demo"]'); await playing(page);
    check((await page.locator('.m-chips [data-id="auto"]').getAttribute('aria-pressed')) === 'true' && (await page.textContent('.m-ab [data-act="after"]')) === M.after, `${lang} ${w} 點一下示範就播放，已經混好`);
    await good(page, lang, '示範工作畫面'); await snap(page, `${lang}-${w}-work`);
    await page.tap('.m-track:nth-of-type(2) [data-act="more"]'); await good(page, lang, '更多設定');
    await page.evaluate(() => scrollTo(0, 99999)); await page.waitForTimeout(150); await snap(page, `${lang}-${w}-mix`);
    if (!kit) { const f = await save(page); check(f.raw.length > 1e6, `${lang} ${w} 匯出`, f.name); await good(page, lang, '匯出完成'); await snap(page, `${lang}-${w}-export`); }
    await page.context().close();
  }
  const app = await open(lang, 375, 812, {init: noMic, ua: X_IOS});
  check(await app.isVisible('#mMicBar') && (await app.textContent('#mMicBar')) === MOBILE[lang].micBar, `${lang} App 內沒有麥克風：開場就有一行提示`);
  await app.tap('.m-ways [data-act="rec"]');
  check((await app.textContent('#mMicTip')) === MOBILE[lang].micApp, `${lang} 按錄音：說明怎麼改用 Safari／Chrome`);
  await good(app, lang, '麥克風說明'); await snap(app, `${lang}-375-inapp`);
  await app.tap('[data-act="sheet-demo"]'); await playing(app);
  check(true, `${lang} App 內照樣能聽示範`);
  await app.context().close();
  const tiny = await open(lang, 320, 568); await good(tiny, lang, '最小手機開場'); await tiny.tap('[data-act="demo"]'); await playing(tiny); await good(tiny, lang, '最小手機工作畫面'); await tiny.context().close();
  const side = await open(lang, 844, 390); await side.tap('[data-act="demo"]'); await playing(side); await good(side, lang, '橫放'); await side.context().close();
}

async function flow() {
  const page = await open('zh-TW', 375, 812), st = f => page.evaluate(f);
  await page.tap('[data-act="demo"]'); await playing(page);
  // 原音／混音：馬上切換，混音器裡真的換了聲音
  await page.waitForTimeout(300);
  const lv = () => page.evaluate(async () => { const s = window.__studio, id = s.project.tracks[1].id; let a = 0, b = 0; for (let k = 0; k < 12; ++k) { await new Promise(r => setTimeout(r, 45)); a = Math.max(a, s.ui.meters.tracks[id] ?? 0); b = Math.max(b, s.ui.meters.tracks[`${id}#dry`] ?? 0); } return [a, b]; });
  const wet = await lv(); await page.tap('[data-act="before"]'); await page.waitForTimeout(150); const raw = await lv(); await page.tap('[data-act="after"]'); await page.waitForTimeout(150); const back = await lv();
  check(wet[0] > 0 && !wet[1] && !raw[0] && raw[1] > 0 && back[0] > 0 && !back[1], '原音／混音切換：播放中直接換', JSON.stringify([wet, raw, back].map(x => x.map(v => +v.toFixed(3)))));
  if (!kit) {
    const a = await save(page), f = readWav24(a.raw), head = new TextDecoder().decode(a.raw.slice(0, 12));
    let peak = 0, sum = 0; for (const x of f.channels[0]) { peak = Math.max(peak, Math.abs(x)); sum += x * x; }
    check(head.startsWith('RIFF') && head.endsWith('WAVE') && f.rate === 48000 && f.channels.length === 2 && a.raw[34] === 24 && peak > .05 && Math.sqrt(sum / f.channels[0].length) > .01, '匯出：24-bit 立體聲 WAV，有聲音', `${a.name}，${(f.channels[0].length / 48000).toFixed(1)} 秒，峰值 ${peak.toFixed(3)}`);
    await page.tap('[data-act="sheet-close"]'); await page.tap('[data-act="before"]'); const b = await save(page);
    check(Buffer.compare(Buffer.from(a.raw), Buffer.from(b.raw)) === 0, '停在「原音」時匯出，存下來的仍是混音'); await page.tap('[data-act="sheet-close"]');
  }
  // 換情境、關掉一個工具
  await page.tap('.m-chips [data-id="muffled"]'); await page.waitForTimeout(200); await settled(page);
  check(await st(() => window.__studio.project.tracks[1].preset) === 'muffled' && !(await st(() => window.__studio.mob.before)), '換情境：立刻重混並回到「混音」');
  await page.tap('.m-chain [data-id="ess"]');
  check(await st(() => window.__studio.project.tracks[1].chain.find(s => s.id === 'ess').on) === false, '點工具可以關掉');
  // 換成自己的歌
  await page.tap('[data-act="over"]'); await page.waitForSelector('.m-hero');
  const pick = async (sel, name, buffer) => { const [c] = await Promise.all([page.waitForEvent('filechooser'), page.tap(sel)]); await c.setFiles({name, mimeType: 'audio/wav', buffer}); };
  await pick('.m-ways [data-act="backing"]', '伴奏很長很長很長很長的檔名測試版本.wav', bk); await page.waitForFunction(() => window.__studio.project.tracks[0].clips.length === 1);
  check(await page.isVisible('.m-mix .m-soft'), '只有伴奏時，說明要先放人聲');
  await pick('.m-track:nth-of-type(2) [data-act="load"]', '人聲.wav', dryV); await page.waitForFunction(() => window.__studio.project.tracks[1].clips.length === 1);
  check(!(await st(() => window.__studio.project.demo)), '匯入伴奏與人聲');
  await page.tap('.m-chips [data-id="auto"]'); await page.waitForTimeout(200); await settled(page);
  // 新增和聲軌，用假麥克風真的錄
  await page.tap('[data-act="add"]'); await page.waitForFunction(() => window.__studio.project.tracks.length === 3);
  await page.waitForTimeout(500);
  await page.tap('.m-track:nth-of-type(3) [data-act="rec-here"]'); await page.waitForSelector('#mOpen'); await good(page, 'zh-TW', '錄音前說明'); await page.tap('[data-act="rec-go"]');
  await page.waitForSelector('.m-recbar.counting'); await good(page, 'zh-TW', '錄音中'); check(/^[1-4]$/.test(await page.textContent('.m-count')), '預備拍倒數');
  await page.waitForFunction(() => window.__studio.ui.rec && window.__studio.ui.pos > window.__studio.ui.rec.from + 60000, null, {timeout: 15000}); await snap(page, 'zh-TW-375-recording');
  await page.tap('.m-recbar [data-act="rec"]'); await page.waitForFunction(() => window.__studio.project.tracks[2].clips.length === 1);
  const rec = await st(() => { const s = window.__studio, c = s.project.tracks[2].clips[0], x = s.engine.sources.get(c.source)[0]; let m = 0; for (const v of x) m = Math.max(m, Math.abs(v)); return {at: c.at, sec: c.length / 48000, peak: m, pos: s.ui.pos, lat: s.project.latencyMs}; });
  check(rec.at === 0 && rec.sec > 1 && rec.peak > .01 && rec.pos === 0, '真的錄到聲音，擺在開頭，播放點回到開頭', JSON.stringify(rec));
  await page.tap('.m-track:nth-of-type(3) [data-act="more"]'); await good(page, 'zh-TW', '三軌、更多設定');
  const o0 = await st(() => window.__studio.project.tracks[2].clips[0].offset); await page.tap('[data-act="early"]');
  check(await st(() => window.__studio.project.tracks[2].clips[0].offset) === o0 + 960 && (await page.textContent('.m-nudge output')) === '-20 ms', '對拍：提早 20 ms');
  await page.tap('.m-track:nth-of-type(3) [data-act="remove"]'); check(await st(() => window.__studio.project.tracks.length) === 2, '刪除和聲軌');
  await page.tap('.m-toast [data-act="undo"]'); check(await st(() => window.__studio.project.tracks.length === 3 && window.__studio.project.tracks[2].clips.length === 1), '復原：錄音回來');
  // 推桿：拉完畫面還活著；換語言不影響專案
  const sl = page.locator('.m-track:nth-of-type(1) [data-act="vol"]'); await sl.evaluate(i => { i.value = -12; i.dispatchEvent(new Event('input', {bubbles: true})); i.dispatchEvent(new Event('change', {bubbles: true})); });
  await page.waitForTimeout(100); check((await page.textContent('.m-track:nth-of-type(1) output')).trim() === '-12.0 dB', '音量推桿');
  await page.selectOption('#mLang', 'ja'); await page.waitForTimeout(100); await good(page, 'ja', '中途換語言'); check(await st(() => window.__studio.project.tracks.length) === 3, '換語言不動專案');
  await page.waitForTimeout(1200); await page.reload(); await page.waitForFunction(() => window.__studio?.mob);
  check(await st(() => window.__studio.project.tracks[2].clips.length) === 1, '重新整理後草稿還在');
  await page.context().close();
}
// 麥克風被拒絕、細項不支援、不能存草稿
async function mic() {
  const page = await open('en', 390, 844, {query: '&nostorage', init: () => { navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('no', 'NotAllowedError'); }; }});
  await page.tap('.m-ways [data-act="rec"]'); await page.tap('[data-act="rec-go"]'); await page.waitForSelector('#mMicTip');
  check((await page.textContent('#mMicTip')) === MOBILE.en.micDenied && !(await page.evaluate(() => window.__studio.ui.rec)), '拒絕麥克風：有說明，畫面照常');
  await good(page, 'en', '麥克風被拒絕'); await page.context().close();
  const p2 = await open('ko', 390, 844, {init: () => { const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices); window.__tries = 0; navigator.mediaDevices.getUserMedia = c => { ++window.__tries; return c.audio === true ? real(c) : Promise.reject(Object.assign(new Error('x'), {name: 'OverconstrainedError'})); }; }});
  await p2.tap('.m-ways [data-act="rec"]'); await p2.tap('[data-act="rec-go"]'); await p2.waitForFunction(() => window.__studio.ui.rec, null, {timeout: 8000});
  check(await p2.evaluate(() => window.__tries) === 2, '細項不支援時改用最簡單的麥克風設定'); await p2.context().close();
}
try {
  const langs = Object.keys(LANGS), jobs = {flow, mic: kit ? async () => {} : mic, ...Object.fromEntries(langs.map(l => [l, () => layout(l)]))};
  const run = Object.entries(jobs).filter(([k]) => !only || only.includes(k));
  // 同一個瀏覽器裡一次最多三條一起跑，快一點又不會把記憶體吃滿。
  const out = [], todo = run.map(([, f], i) => [i, f]);
  await Promise.all([1, 2, 3].map(async () => { for (let j; (j = todo.shift());) [out[j[0]]] = await Promise.allSettled([j[1]()]); }));
  out.forEach((r, i) => { if (r.status === 'rejected') check(false, `${run[i][0]} 沒跑完`, String(r.reason?.message ?? r.reason).slice(0, 600)); });
  check(!errors.length, '沒有程式錯誤', errors.slice(0, 4).join(' | ')); check(!nets.length, '除了網頁本身，沒有任何連線', nets.slice(0, 4).join(' | '));
} finally { await browser.close(); }
console.log(`\n手機版 ${ran - bad}/${ran} 過`);
process.exitCode = bad ? 1 : 0;
