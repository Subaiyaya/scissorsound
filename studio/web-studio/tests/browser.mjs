// SPDX-License-Identifier: AGPL-3.0-only
// 真的瀏覽器（本機 Edge 無頭、靜音）把錄音室從頭操作一遍。在 studio/ 執行：
//   node web-studio/build.mjs build-web web-studio/dist && node web-studio/tests/browser.mjs
// 麥克風：一律用 Chromium 的假裝置或「播放接回錄音」的延遲線，不碰真的麥克風。
import {writeFileSync, mkdirSync, readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {launch} from './browser-lib.mjs';
import {voice} from '../../web/signal.mjs';
import {wav24, readWav24} from '../src/core/wav.mjs';

const dist = resolve('web-studio/dist'), shots = resolve('web-studio/dist/shots');
mkdirSync(shots, {recursive: true});
const url = (q = '') => `${pathToFileURL(resolve(dist, 'index.html')).href}?mute&lang=zh-TW${q}`;
const results = [];
const check = (ok, what, detail = '') => { results.push({ok: !!ok, what, detail}); console.log(`${ok ? '✔' : '✖'} ${what}${detail ? ` — ${detail}` : ''}`); };

const backing = wav24(voice(48000, 2, 12).map(x => x.map(v => v * .6)), 48000).bytes;
const vocal = wav24(voice(48000, 1, 6), 48000).bytes;
const LOOP = 1234; // 假的「喇叭到麥克風」延遲（樣本）

const browser = await launch();
try {
  const ctx = await browser.newContext({viewport: {width: 1440, height: 900}, acceptDownloads: true});
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(url(`&loopback=${LOOP}`));
  await page.waitForFunction(() => window.__studio);
  await page.screenshot({path: `${shots}/empty.png`});
  check(await page.locator('.et-card').count() === 9, '第一次打開：空白狀態列出九款工具');

  // 1. 匯入伴奏（真的走檔案選擇視窗）
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('#btnImportBacking')]);
  await chooser.setFiles({name: 'backing.wav', mimeType: 'audio/wav', buffer: Buffer.from(backing)});
  await page.waitForFunction(() => window.__studio.project.tracks[0].clips.length === 1);
  check(true, '伴奏匯入（WAV 解碼、放在 0 秒）');
  // 2. 匯入乾聲到人聲軌、套情境
  await page.evaluate(async b64 => {
    const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    await window.__studio.importFiles([new File([bytes], 'dry.wav', {type: 'audio/wav'})], window.__studio.project.tracks[1].id, 96000);
  }, Buffer.from(vocal).toString('base64'));
  await page.click('[data-preset="auto"]');
  const idle = async () => { await page.waitForTimeout(400); return page.waitForFunction(() => { const s = window.__studio; return s.project.tracks.every(t => !s.engine.jobs.has(t.id)) && s.project.tracks.every(t => s.engine.result(t.id)); }, null, {timeout: 120000}); }; // 先等改動的 120 ms 排程
  await idle();
  check(await page.locator('.tool-sticker').count() === 6, '一鍵情境：鏈上 6 張貼紙', String(await page.locator('.tool-sticker').count()));

  // 2b. 改一個旋鈕：播放頭附近先出預覽（畫面標示「預覽」），整段算完和不用存檔點、從頭算的結果逐樣本相同
  for (const round of [1, 2]) {
    const fast = await page.evaluate(async amount => {
      const s = window.__studio, id = s.project.tracks[1].id;
      s.ui.pos = 48000 * 3;
      const t0 = performance.now();
      s.doc.change('k', p => { p.tracks[1].chain.find(x => x.id === 'glue').values.amount = amount; });
      let previewAt = null, chip = false, label = '';
      while (performance.now() - t0 < 60000) {
        await new Promise(r => setTimeout(r, 20));
        const st = s.ui.busy[id];
        if (st?.preview && previewAt === null) { previewAt = performance.now() - t0; chip = !document.getElementById('syncChip').hidden; label = document.querySelector('.viz-busy')?.textContent ?? document.querySelector(`[data-busy="${id}"]`).textContent; }
        if (!s.engine.jobs.has(id) && s.engine.result(id) && performance.now() - t0 > 300) break;
      }
      return {previewAt, doneAt: performance.now() - t0, chip, label, start: s.engine.result(id).start};
    }, round === 1 ? 70 : 30);
    check(fast.previewAt !== null && fast.chip && /預覽/.test(fast.label), `第 ${round} 次改參數：先出預覽並清楚標示`, JSON.stringify(fast));
  }
  const identical = await page.evaluate(async () => {
    const s = window.__studio, id = s.project.tracks[1].id, a = await s.fetchAudio(id);
    s.engine.renderer.forget(id); s.engine.cache.delete(id); s.engine.current.delete(id);
    await s.engine.sync(s.project);
    const b = await s.fetchAudio(id);
    let bad = 0; for (let c = 0; c < a.length; ++c) for (let i = 0; i < a[c].length; ++i) if (a[c][i] !== b[c][i]) ++bad;
    return {bad, len: a[0].length, start: s.engine.result(id).start};
  });
  check(identical.bad === 0 && identical.start === 0, '接著存檔點算的最終結果＝從頭整段算（逐樣本）', JSON.stringify(identical));

  const owned = await page.evaluate(async () => { const s = window.__studio; await s.ensureAudio(); await new Promise(r => setTimeout(r, 200)); return s.project.tracks.map(t => s.engine.result(t.id)?.audio === null); });
  check(owned.every(Boolean), '成品只放在混音器（主畫面不留第二份）', JSON.stringify(owned));
  // 3. 工具面板：真的錶頭資料
  for (const tool of ['eq', 'glue', 'ride', 'push', 'ess', 'click']) {
    await page.click(`.tool-sticker[data-tool="${tool}"]`);
    await page.evaluate(() => { window.__studio.ui.pos = 96000 + 48000 * 2; });
    const has = await page.evaluate(id => {
      const s = window.__studio, r = s.engine.result(s.ui.sel), m = r?.meters?.[id];
      if (!m) return false;
      const vals = new Set(); for (let i = 0; i < m.data.length; i += m.count) vals.add(m.data[i]);
      return vals.size > 10;
    }, tool);
    check(has, `${tool} 面板有真的錶頭資料（處理時記下的）`);
  }
  await page.click('.tool-sticker[data-tool="eq"]');
  await page.waitForTimeout(300);
  const eqCurve = await page.evaluate(() => window.__studio.ui.curve);
  const at = f => eqCurve.reduce((a, b) => Math.abs(Math.log(b.f / f)) < Math.abs(Math.log(a.f / f)) ? b : a).db;
  check(eqCurve && at(3600) > 2.5 && at(3600) < 4.5 && at(30) < -3, 'EQ 曲線用真的核心量：3.6 kHz 約 +3.5 dB、低頻被切', `3.6k ${at(3600).toFixed(2)} dB，30 Hz ${at(30).toFixed(1)} dB`);

  // 圖上的點可以拖：拖 EQ 第 6 段
  await page.click('[data-band="6"]');
  const box = await page.locator('canvas.tool-graph').boundingBox();
  const before = await page.evaluate(() => window.__studio.project.tracks[1].chain.find(s => s.id === 'eq').values.gain6);
  const fx = f => box.x + Math.log10(f / 20) / 3 * box.width, dy = db => box.y + box.height / 2 - db / 18 * box.height * .42;
  await page.mouse.move(fx(3600), dy(3.5)); await page.mouse.down(); await page.mouse.move(fx(3600), dy(9), {steps: 6}); await page.mouse.up();
  const after = await page.evaluate(() => window.__studio.project.tracks[1].chain.find(s => s.id === 'eq').values.gain6);
  check(after > before + 3, '拖 EQ 圖上的點：第 6 段增益跟著變', `${before} → ${after}`);
  const undoSteps = await page.evaluate(() => window.__studio.doc.undoList.length);
  // 貼紙拖拉換順序、鍵盤換順序
  const order = () => page.evaluate(() => window.__studio.project.tracks[1].chain.map(s => s.id).join(','));
  const o1 = await order();
  const a = await page.locator('.tool-sticker').nth(0).boundingBox(), c = await page.locator('.tool-sticker').nth(2).boundingBox();
  await page.mouse.move(a.x + 40, a.y + 20); await page.mouse.down(); await page.mouse.move(c.x + c.width - 5, c.y + 20, {steps: 10}); await page.mouse.up();
  const o2 = await order();
  check(o2 !== o1 && o2.split(',')[0] !== o1.split(',')[0], '拖拉貼紙換順序', `${o1} → ${o2}`);
  await page.locator('.tool-sticker').nth(0).focus();
  await page.keyboard.press('Alt+ArrowRight');
  const o3 = await order();
  check(o3.split(',')[1] === o2.split(',')[0], '鍵盤 Alt＋→ 換順序', o3);
  await page.screenshot({path: `${shots}/main.png`});
  await page.locator('.rack').screenshot({path: `${shots}/rack.png`});

  // 4. 播放＝匯出：同一個 worklet 放進 OfflineAudioContext 跑，和匯出逐樣本比對
  await idle();
  const eq = await page.evaluate(async () => {
    const s = window.__studio, p = s.project, rate = 48000;
    const ex = await s.engine.exportMix(p);
    const off = new OfflineAudioContext(2, ex.frames + 48000, rate);
    await off.audioWorklet.addModule(URL.createObjectURL(new Blob([document.getElementById('code-mixer').textContent], {type: 'text/javascript'})));
    const init = [];
    for (const t of p.tracks) { const d = await s.fetchAudio(t.id); if (d) init.push({type: 'audio', id: t.id, data: d}); }
    init.push({type: 'params', tracks: p.tracks, limiter: p.limiter, metro: {on: false}}, {type: 'play', start: 0});
    const node = new AudioWorkletNode(off, 'ss-mixer', {numberOfInputs: 0, outputChannelCount: [2], processorOptions: {init}});
    node.connect(off.destination);
    let ctx0 = null;
    node.port.onmessage = e => { if (e.data.type === 'started') ctx0 = e.data.ctx0; };
    const out = await off.startRendering();
    for (let k = 0; k < 100 && ctx0 === null; ++k) await new Promise(r => setTimeout(r, 20));
    const L = out.getChannelData(0), R = out.getChannelData(1);
    let bad = 0, first = -1;
    for (let i = 0; i < ex.frames; ++i) if (L[ctx0 + i] !== ex.L[i] || R[ctx0 + i] !== ex.R[i]) { ++bad; if (first < 0) first = i; }
    let peak = 0; for (let i = 0; i < ex.frames; ++i) peak = Math.max(peak, Math.abs(ex.L[i]));
    return {bad, first, ctx0, frames: ex.frames, peak};
  });
  check(eq.bad === 0 && eq.peak > .01, '瀏覽器裡：AudioWorklet 播放與匯出逐樣本相同', JSON.stringify(eq));

  // 5. 匯出 WAV 真的下載，內容等於混音（24-bit 量化內）
  await page.click('#btnExport');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#exportGo')]);
  const file = readWav24(new Uint8Array(readFileSync(await dl.path())));
  const ref = await page.evaluate(async () => { const s = window.__studio, ex = await s.engine.exportMix(s.project); return {L: Array.from(ex.L.subarray(0, 480000)), frames: ex.frames}; });
  let maxd = 0;
  for (let i = 0; i < ref.L.length; ++i) maxd = Math.max(maxd, Math.abs(file.channels[0][i] - ref.L[i]));
  check(file.rate === 48000 && file.channels.length === 2 && file.channels[0].length === ref.frames && maxd <= 1 / 8388608, '下載的 24-bit WAV 就是聽到的混音', `差 ${maxd.toExponential(2)}，${dl.suggestedFilename()}`);
  check((await page.textContent('#exportStatus')).includes('安全限幅器沒有動'), '匯出視窗老實說明限幅器有沒有動', await page.textContent('#exportStatus'));
  await page.click('#exportClose');

  // 6. 延遲量測：播放接回錄音的延遲線（1234 樣本）
  await page.click('#latChip');
  await page.click('#latMeasure');
  await page.waitForFunction(() => !document.getElementById('latMeasure').disabled && document.getElementById('latResult').textContent.includes('ms'), null, {timeout: 20000});
  const lat = await page.evaluate(() => window.__studio.project.latencyMs);
  check(Math.abs(lat * 48 - LOOP) <= 1.5, '自動量測量到延遲線的長度', `${lat} ms = ${(lat * 48).toFixed(1)} 樣本（應為 ${LOOP}）`);
  await page.click('#latClose');

  // 7. 錄音（延遲線當麥克風）：關節拍器、無預備拍，錄進第二條人聲軌，檢查擺位
  await page.evaluate(lat => {
    const s = window.__studio;
    s.doc.change('t', p => { p.metronome = false; p.countIn = 0; p.latencyMs = lat; });
  }, LOOP / 48);
  await page.click('#btnAddVocal');
  const v2 = await page.evaluate(() => window.__studio.project.tracks[2].id);
  await page.click(`.th-row[data-track="${v2}"] [data-act="arm"]`);
  // 把其他人聲軌靜音，錄到的就只有伴奏，拿來對照
  await page.evaluate(() => { const s = window.__studio; s.doc.change('m', p => { p.tracks[1].mute = true; }); s.sendParams(); s.ui.pos = 48000; });
  await page.click('#btnRec');
  await page.waitForTimeout(3500);
  await page.click('#btnRec');
  await page.waitForFunction(id => window.__studio.project.tracks.find(t => t.id === id).clips.length === 1, v2, {timeout: 10000});
  const align = await page.evaluate(async id => {
    const s = window.__studio, p = s.project, c = p.tracks.find(t => t.id === id).clips[0], rec = s.engine.sources.get(c.source)[0];
    const bk = await s.fetchAudio('backing'), [gl, gr] = [1, 1]; // 伴奏 0 dB、正中
    let best = 0, lag = 0;
    for (let d = -40; d <= 40; ++d) { let sum = 0; for (let j = 2000; j < 60000; ++j) sum += rec[c.offset + j] * (bk[0][c.at + j + d] * gl + bk[1][c.at + j + d] * gr) / 2; if (sum > best) { best = sum; lag = d; } }
    let maxd = 0; for (let j = 2000; j < 60000; ++j) maxd = Math.max(maxd, Math.abs(rec[c.offset + j] - (bk[0][c.at + j] + bk[1][c.at + j]) / 2));
    return {at: c.at, lag, maxd, length: c.length};
  }, v2);
  check(align.at === 48000 && align.lag === 0, '錄音（延遲補償後）和伴奏對齊到同一個樣本', JSON.stringify(align));
  // 重錄：同一段再錄一次，舊的被蓋掉，復原拿得回來
  const take1 = await page.evaluate(id => window.__studio.project.tracks.find(t => t.id === id).clips[0].source, v2);
  await page.evaluate(() => { window.__studio.ui.pos = 48000; });
  await page.click('#btnRec'); await page.waitForTimeout(2000); await page.click('#btnRec');
  await page.waitForFunction(([id, s1]) => window.__studio.project.tracks.find(t => t.id === id).clips.some(c => c.source !== s1), [v2, take1], {timeout: 10000});
  await page.click('#btnUndo');
  const back = await page.evaluate(([id, s1]) => { const s = window.__studio; return s.project.tracks.find(t => t.id === id).clips.map(c => c.source).join() === s1 && s.engine.sources.has(s1); }, [v2, take1]);
  check(back, '重錄後按復原：第一次的錄音完整回來');
  await page.click('#btnRedo');

  // 8. 剪開、刪除、復原（鍵盤）
  await page.evaluate(() => { window.__studio.ui.pos = 48000 * 2.5; });
  await page.click(`.lane[data-track="${v2}"] .clip`);
  const nClips = () => page.evaluate(id => window.__studio.project.tracks.find(t => t.id === id).clips.length, v2);
  const n0 = await nClips();
  await page.evaluate(() => { window.__studio.ui.pos = 48000 * 2.5; });
  await page.keyboard.press('s');
  const n1 = await nClips();
  await page.keyboard.press('Delete');
  const n2 = await nClips();
  await page.keyboard.press('Control+z'); await page.keyboard.press('Control+z');
  const n3 = await nClips();
  check(n1 === n0 + 1 && n2 === n1 - 1 && n3 === n0, '剪開（S）、刪除（Delete）、復原（Ctrl+Z）', `${n0}→${n1}→${n2}→${n3}`);
  // 拖拉片段移動（對齊拍點）
  const clip = page.locator(`.lane[data-track="${v2}"] .clip`).first(), cb = await clip.boundingBox();
  const at0 = await page.evaluate(id => window.__studio.project.tracks.find(t => t.id === id).clips[0].at, v2);
  await page.mouse.move(cb.x + cb.width / 2, cb.y + 30); await page.mouse.down(); await page.mouse.move(cb.x + cb.width / 2 + 60, cb.y + 30, {steps: 8}); await page.mouse.up();
  const at1 = await page.evaluate(id => window.__studio.project.tracks.find(t => t.id === id).clips[0].at, v2);
  check(at1 > at0 && at1 % 24000 === 0, '拖拉片段移動，落在拍點上', `${at0} → ${at1}`);

  // 9. 草稿：重新整理後一樣
  await page.waitForTimeout(1500);
  const saved = await page.evaluate(() => JSON.stringify(window.__studio.project));
  await page.reload();
  await page.waitForFunction(() => window.__studio);
  const reloaded = await page.evaluate(() => JSON.stringify(window.__studio.project));
  check(reloaded === saved, '重新整理：草稿完整回來（專案）');
  const audioBack = await page.evaluate(() => { const s = window.__studio; return [...s.engine.sources.keys()].length; });
  check(audioBack >= 3, '重新整理：音檔也回來', String(audioBack));
  check((await page.textContent('#toast')).includes('上次的草稿'), '告訴使用者已打開上次的草稿');

  // 10. 草稿壞掉：直接把 IndexedDB 裡的專案改壞，重新整理
  await page.evaluate(() => new Promise(r => { const q = indexedDB.open('scissorsound-studio', 1); q.onsuccess = () => { const tx = q.result.transaction('draft', 'readwrite'); tx.objectStore('draft').put('{"sum":"0","json":"{}"}', 'project'); tx.oncomplete = r; }; }));
  await page.reload();
  await page.waitForFunction(() => window.__studio);
  check((await page.textContent('#toast')).includes('壞掉'), '草稿壞掉：不硬開、清楚告知、從空白開始', await page.textContent('#toast'));
  const kept = await page.evaluate(() => new Promise(r => { const q = indexedDB.open('scissorsound-studio', 1); q.onsuccess = () => { const g = q.result.transaction('draft').objectStore('draft').getAllKeys(); g.onsuccess = () => r(g.result.filter(k => String(k).startsWith('broken:')).length); }; }));
  check(kept === 1, '壞掉的草稿另外留著，沒有刪');

  // 11. 不能存草稿時清楚警告
  const p2 = await ctx.newPage();
  await p2.goto(url('&nostorage'));
  await p2.waitForFunction(() => window.__studio);
  check(await p2.locator('.storage-bar').isVisible() && (await p2.textContent('.storage-bar')).includes('不能存草稿'), '不能存草稿：畫面上方紅色警告');
  await p2.close();

  // 12. 其他四種語言
  for (const [lang, word] of [['en', 'Export mix'], ['ja', 'ミックスを書き出す'], ['ko', '믹스 내보내기'], ['zh-CN', '导出混音']]) {
    const p3 = await ctx.newPage();
    await p3.goto(url().replace('lang=zh-TW', `lang=${lang}`));
    await p3.waitForFunction(() => window.__studio);
    check((await p3.textContent('#btnExport')) === word, `${lang} 介面文字`);
    await p3.close();
  }

  // 13. 手機：老實的通知，不是壞掉的編輯器
  const phone = await browser.newContext({viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true});
  const pp = await phone.newPage();
  await pp.goto(url());
  await pp.waitForTimeout(800);
  check(await pp.locator('#phone').isVisible() && !(await pp.locator('#shell').isVisible()), '手機：顯示說明，不開編輯器');
  await pp.screenshot({path: `${shots}/phone.png`});
  await phone.close();

  // 13b. 真的走 getUserMedia（Chromium 假麥克風裝置，會發出嗶聲），在 file:// 下錄 1.5 秒
  const pm = await ctx.newPage();
  await pm.goto(url('&nostorage'));
  await pm.waitForFunction(() => window.__studio);
  await pm.evaluate(() => { window.__studio.doc.change('t', p => { p.countIn = 0; p.metronome = false; }); });
  await pm.click('#btnRec');
  await pm.waitForTimeout(1800);
  await pm.click('#btnRec');
  await pm.waitForFunction(() => window.__studio.project.tracks[1].clips.length === 1, null, {timeout: 8000}).catch(() => {});
  const mic = await pm.evaluate(() => {
    const s = window.__studio, c = s.project.tracks[1].clips[0];
    if (!c) return {ok: false, secure: window.isSecureContext};
    const x = s.engine.sources.get(c.source)[0]; let peak = 0; for (const v of x) peak = Math.max(peak, Math.abs(v));
    return {ok: true, secure: window.isSecureContext, seconds: x.length / 48000, peak};
  });
  check(mic.ok && mic.peak > .01 && mic.seconds > 1, 'file:// 下真的用 getUserMedia 錄到聲音（假麥克風）', JSON.stringify(mic));
  await pm.close();

  // 14. CSP：連線一律被擋
  const blocked = await page.evaluate(async () => { try { await fetch('https://example.com'); return false; } catch { return true; } });
  check(blocked, "CSP connect-src 'none'：網頁連不出去");
  check(!errors.filter(e => !/Content Security Policy|example\.com|Failed to fetch/.test(e)).length, '過程中沒有程式錯誤', errors.join(' | ').slice(0, 400));
} finally {
  await browser.close();
}
writeFileSync(resolve(dist, 'browser-report.json'), JSON.stringify(results, null, 1));
const failed = results.filter(r => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} 過`);
process.exitCode = failed.length ? 1 : 0;
