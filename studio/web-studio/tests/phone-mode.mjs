// SPDX-License-Identifier: AGPL-3.0-only
// 手機首次介面選擇、雙向即時切換（不重載）、手動逐音修音、觸控版面（360/390 直橫放）、
// 跨重開持久化、阻斷儲存、舊草稿保護、錄音中切換無損、音訊與匯出一致性實測（走本機 HTTP 迴路）。
import {createServer} from 'node:http';
import {mkdirSync, readFileSync, writeFileSync, rmSync} from 'node:fs';
import {resolve} from 'node:path';
import {createRequire} from 'node:module';
import {execSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {wav24, readWav24} from '../src/core/wav.mjs';
import {trackPitch, midiToHz} from '../src/core/tune.mjs';
import {STUDIO} from '../src/ui/strings.mjs';
import {LANG_ORDER} from '../../web/app/lang.mjs';

const require = createRequire(import.meta.url);
const pw = require(process.env.PW ?? 'playwright');
const EDGE = process.env.EDGE ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const LOCK = process.env.BROWSER_LOCK ?? 'browser.lock';
const R = 48000;

const dist = resolve('web-studio/dist');
const htmlPath = resolve(process.env.HTML_PATH ?? resolve(dist, 'index.html'));
const shots = resolve(process.env.SHOTS ?? resolve(dist, 'shots-phone-mode'));
const reportPath = resolve(process.env.REPORT_PATH ?? resolve(dist, 'phone-mode-report.json'));
mkdirSync(shots, {recursive: true});

const results = [];
const metrics = {};
const check = (ok, what, detail = '') => {
  results.push({ok: !!ok, what, detail});
  console.log(`${ok ? '✔' : '✖'} ${what}${detail ? ` — ${detail}` : ''}`);
};

function memPct() {
  try {
    return Number(execSync('powershell -NoProfile -c "$o=Get-CimInstance Win32_OperatingSystem; [math]::Round(100-($o.FreePhysicalMemory/$o.TotalVisibleMemorySize*100),1)"').toString().trim());
  } catch { return 0; }
}
const ramStart = memPct();
if (ramStart >= 70) throw new Error(`RAM ${ramStart}% >= 70%，停止啟動瀏覽器`);

function synthTone(specs, totalSec = 2.8) {
  const n = Math.round(totalSec * R), x = new Float32Array(n);
  for (const sp of specs) {
    const s0 = Math.round(sp.start * R), s1 = Math.round(sp.end * R), fade = Math.round(0.015 * R);
    let ph = 0;
    for (let i = s0; i < s1 && i < n; ++i) {
      const t = (i - s0) / R;
      const vib = sp.vibDepth ? sp.vibDepth * Math.sin(2 * Math.PI * (sp.vibHz ?? 5.5) * t) : 0;
      ph += 2 * Math.PI * midiToHz(sp.midi + vib) / R;
      const env = Math.min(1, (i - s0) / fade, (s1 - 1 - i) / fade);
      x[i] += 0.30 * env * (Math.sin(ph) + 0.45 * Math.sin(2 * ph) + 0.18 * Math.sin(3 * ph));
    }
  }
  return x;
}
function medianMidi(arr, s0, s1) {
  const tr = trackPitch(arr.subarray(s0, s1), R);
  const v = [];
  for (let i = 0; i < tr.count; ++i) if (tr.midi[i] > 0) v.push(tr.midi[i]);
  v.sort((a, b) => a - b);
  return v.length ? v[v.length >> 1] : 0;
}
const sha256 = buf => createHash('sha256').update(buf).digest('hex').toUpperCase();

const bkWav = wav24([synthTone([{start: 0.1, end: 3.0, midi: 57}], 3.2), synthTone([{start: 0.1, end: 3.0, midi: 60}], 3.2)], R).bytes;
const v1Wav = wav24([synthTone([
  {start: 0.35, end: 1.25, midi: 69, vibDepth: 0.35, vibHz: 5.5},
  {start: 1.55, end: 2.35, midi: 72}
], 2.8)], R).bytes;
const v2Wav = wav24([synthTone([{start: 0.4, end: 1.6, midi: 64}], 2.2)], R).bytes;
const demoMp3 = readFileSync(resolve('web/app/art/demo.mp3'));

// 單次本機 HTTP 迴路伺服器（測真實 HTTP origin + localStorage + IndexedDB + AudioWorklet）
const htmlBytes = readFileSync(htmlPath);
const srv = createServer((req, res) => {
  res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store'});
  res.end(htmlBytes);
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const port = srv.address().port;
const baseUrl = `http://127.0.0.1:${port}/`;
const url = (lang = 'zh-TW', q = '') => `${baseUrl}?mute&lang=${lang}${q}`;

const phoneOpts = (w, h) => ({
  viewport: {width: w, height: h},
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
  acceptDownloads: true
});

const errors = [];
function attachErrors(page, tag) {
  page.on('pageerror', e => errors.push(`${tag}: ${e.message}`));
  page.on('console', m => { if (m.type() === 'error') errors.push(`${tag}: ${m.text()}`); });
}

const idle = async page => {
  await page.waitForTimeout(300);
  await page.waitForFunction(() => {
    const s = window.__studio;
    return s && s.project.tracks.every(t => !s.engine.jobs.has(t.id) && s.engine.result(t.id));
  }, null, {timeout: 60000});
};

// 通用手機完整介面版面稽核：無橫向溢出、按鈕不裁切、切換鈕可見可按、視窗內無不可觸及對話框
const auditFullPhone = page => page.evaluate(() => {
  const out = [];
  const de = document.documentElement;
  if (de.scrollWidth > de.clientWidth + 1) out.push(`橫向溢出 ${de.scrollWidth}>${de.clientWidth}`);
  const sw = document.getElementById('btnSwitchMode');
  const sr = sw?.getBoundingClientRect();
  if (!sw || sw.hidden || !sr || sr.width < 40 || sr.height < 35 || sr.right > de.clientWidth + 1 || sr.left < -1) {
    out.push(`切換鈕不可達 ${JSON.stringify(sr)}`);
  }
  const ex = document.getElementById('btnExport');
  const er = ex?.getBoundingClientRect();
  if (!ex || !er || er.right > de.clientWidth + 1 || er.left < -1) out.push(`匯出鈕超出畫面 ${JSON.stringify(er)}`);
  const pe = document.getElementById('pitchEditor');
  if (pe && !pe.hidden) {
    const cv = document.getElementById('peCanvas')?.getBoundingClientRect();
    if (!cv || cv.height < 180 || cv.width < 260) out.push(`鋼琴捲簾太小 ${cv?.width}x${cv?.height}`);
  }
  for (const d of document.querySelectorAll('dialog[open]')) {
    const r = d.getBoundingClientRect();
    if (r.width > de.clientWidth + 1 || r.height > window.innerHeight + 1 || r.left < -1 || r.top < -1) {
      out.push(`對話框超出視窗 ${d.id}: ${r.width.toFixed(0)}x${r.height.toFixed(0)}`);
    }
  }
  return out;
});

// 寫鎖
writeFileSync(LOCK, String(process.pid));
let browser = null;
const profileDir = resolve(dist, 'tmp-phone-profile');
rmSync(profileDir, {recursive: true, force: true});

try {
  browser = await pw.chromium.launch({
    executablePath: EDGE,
    headless: true,
    args: ['--headless=new', '--mute-audio', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required']
  });

  // ===== 1. 桌機預設完整介面、不跳手機選擇窗、無手機切換鈕 =====
  {
    const ctx = await browser.newContext({viewport: {width: 1440, height: 900}});
    const page = await ctx.newPage();
    attachErrors(page, 'desktop');
    await page.goto(url('zh-TW'));
    await page.waitForFunction(() => window.__studio);
    const st = await page.evaluate(() => ({
      mode: window.__studio.mode,
      phoneDevice: window.__studio.phoneDevice,
      dlgOpen: document.getElementById('modeDlg').open,
      shellVisible: !document.getElementById('shell').hidden,
      switchHidden: document.getElementById('btnSwitchMode').hidden,
      quickTuneHidden: document.getElementById('btnQuickTune').hidden
    }));
    check(st.mode === 'full' && !st.phoneDevice && !st.dlgOpen && st.shellVisible && st.switchHidden && st.quickTuneHidden,
      '桌機預設完整介面：不跳選擇窗、無手機切換鈕', JSON.stringify(st));
    await ctx.close();
  }

  // ===== 2. 手機首次訪問（360×800、390×844、800×360、844×390）五語選擇對話框無障礙與版面 =====
  for (const [w, h, tag] of [[360, 800, '360x800'], [390, 844, '390x844'], [800, 360, '800x360'], [844, 390, '844x390']]) {
    const ctx = await browser.newContext(phoneOpts(w, h));
    const page = await ctx.newPage();
    attachErrors(page, `chooser-${tag}`);
    await page.goto(url('zh-TW'));
    await page.waitForFunction(() => window.__studio);
    await page.waitForSelector('#modeDlg[open]');
    const info = await page.evaluate(() => {
      const dlg = document.getElementById('modeDlg');
      const r = dlg.getBoundingClientRect();
      const sBtn = dlg.querySelector('[data-mode-pick="simple"]');
      const fBtn = dlg.querySelector('[data-mode-pick="full"]');
      const sr = sBtn.getBoundingClientRect(), fr = fBtn.getBoundingClientRect();
      return {
        open: dlg.open,
        shellHidden: document.getElementById('shell').hidden,
        mappHidden: document.getElementById('mapp').hidden,
        hasH1: !!dlg.querySelector('h1'),
        labelledBy: dlg.getAttribute('aria-labelledby'),
        noRedundantRole: !dlg.hasAttribute('role') && !dlg.hasAttribute('aria-modal'),
        simpleTxt: sBtn.textContent.trim(),
        fullTxt: fBtn.textContent.trim(),
        fitsW: r.left >= -1 && r.right <= window.innerWidth + 1,
        fitsH: r.top >= -1 && r.bottom <= window.innerHeight + 1,
        sH: Math.round(sr.height), fH: Math.round(fr.height)
      };
    });
    await page.screenshot({path: `${shots}/chooser_${tag}_zhTW.png`});
    // 按 Esc 不能略過首次選擇
    await page.keyboard.press('Escape');
    const stillOpen = await page.evaluate(() => document.getElementById('modeDlg').open);
    check(info.open && info.shellHidden && info.mappHidden && info.hasH1 && info.labelledBy === 'modeDlgTitle' && info.noRedundantRole
      && info.simpleTxt.includes('手機簡化版') && info.fullTxt.includes('完整介面')
      && info.fitsW && info.fitsH && info.sH >= 60 && info.fH >= 60 && stillOpen,
      `手機首次選擇對話框（${tag} 繁中）：無障礙、完整顯示、Esc 不跳過`, JSON.stringify({fitsW: info.fitsW, fitsH: info.fitsH, sH: info.sH, fH: info.fH, stillOpen}));
    await ctx.close();
  }

  // 五語選擇框文字驗證（en / ja / ko / zh-TW / zh-CN）
  {
    const langOk = [];
    for (const lg of LANG_ORDER) {
      const ctx = await browser.newContext(phoneOpts(360, 800));
      const page = await ctx.newPage();
      attachErrors(page, `chooser-${lg}`);
      await page.goto(url(lg));
      await page.waitForSelector('#modeDlg[open]');
      const got = await page.evaluate(() => ({
        title: document.getElementById('modeDlgTitle').textContent.trim(),
        simple: document.querySelector('[data-mode-pick="simple"] strong').textContent.trim(),
        full: document.querySelector('[data-mode-pick="full"] strong').textContent.trim(),
        overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1
      }));
      const S = STUDIO[lg];
      langOk.push(got.title === S.modeTitle && got.simple === S.modeSimple && got.full === S.modeFull && !got.overflow);
      await ctx.close();
    }
    check(langOk.every(Boolean), '五種語言（en/ja/ko/zh-TW/zh-CN）首次選擇對話框齊全無溢出', JSON.stringify(langOk));
  }

  // ===== 3. 舊草稿回訪（尚無模式偏好）：仍先跳選擇框，選任一模式皆完整保留草稿 =====
  {
    const ctx = await browser.newContext(phoneOpts(390, 844));
    const page = await ctx.newPage();
    attachErrors(page, 'returning-draft');
    await page.goto(url('zh-TW'));
    await page.waitForSelector('#modeDlg[open]');
    await page.tap('[data-mode-pick="simple"]');
    await page.waitForFunction(() => window.__studio?.mob);
    // 匯入 demo.mp3 存成草稿
    await page.evaluate(async b64 => {
      const s = window.__studio;
      const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
      await s.importFiles([new File([bytes], 'returning-vocal.mp3', {type: 'audio/mpeg'})], s.project.tracks[1].id, 0);
      await s.save();
    }, demoMp3.toString('base64'));
    // 模擬舊版回訪：草稿在 IndexedDB，但沒有 ss-ui-mode 偏好
    await page.evaluate(() => { localStorage.removeItem('ss-ui-mode'); });
    await page.reload();
    await page.waitForFunction(() => window.__studio);
    await page.waitForSelector('#modeDlg[open]');
    const preChoose = await page.evaluate(() => ({
      dlgOpen: document.getElementById('modeDlg').open,
      hasClip: window.__studio.project.tracks[1].clips.length === 1
    }));
    await page.tap('[data-mode-pick="full"]');
    await page.waitForFunction(() => window.__studio.mode === 'full');
    await page.waitForTimeout(250);
    const postChoose = await page.evaluate(() => ({
      mode: window.__studio.mode,
      clips: window.__studio.project.tracks[1].clips.length,
      name: window.__studio.project.tracks[1].clips[0]?.name,
      toast: document.getElementById('toast').textContent
    }));
    check(preChoose.dlgOpen && preChoose.hasClip && postChoose.mode === 'full' && postChoose.clips === 1 && postChoose.name === 'returning-vocal',
      '舊草稿回訪（無模式偏好）：先問介面選擇，選完完整保留草稿', JSON.stringify({preChoose, postChoose}));
    await ctx.close();
  }

  // ===== 4. 阻斷儲存（&nostorage 與 localStorage 拋錯）：仍可記憶體內安全切換、轉向換語不重跳 =====
  {
    const ctx = await browser.newContext(phoneOpts(360, 800));
    await ctx.addInitScript(() => {
      Object.defineProperty(window, 'localStorage', {
        configurable: true,
        get() { throw new DOMException('blocked', 'SecurityError'); }
      });
    });
    const page = await ctx.newPage();
    attachErrors(page, 'blocked-storage');
    await page.goto(url('zh-TW', '&nostorage'));
    await page.waitForSelector('#modeDlg[open]');
    await page.evaluate(() => { window.__stayToken = 'blocked-ok'; });
    await page.tap('[data-mode-pick="simple"]');
    await page.waitForFunction(() => window.__studio.mode === 'simple');
    await page.tap('[data-act="mode-full"]');
    await page.waitForFunction(() => window.__studio.mode === 'full');
    await page.setViewportSize({width: 800, height: 360});
    await page.waitForTimeout(150);
    await page.selectOption('#langSel', 'en');
    await page.waitForTimeout(150);
    await page.tap('#btnSwitchMode');
    await page.waitForFunction(() => window.__studio.mode === 'simple');
    const st = await page.evaluate(() => ({
      mode: window.__studio.mode,
      dlgOpen: document.getElementById('modeDlg').open,
      token: window.__stayToken,
      lang: document.documentElement.lang
    }));
    check(st.mode === 'simple' && !st.dlgOpen && st.token === 'blocked-ok' && st.lang === 'en',
      '儲存被完全阻斷（localStorage 拋錯 + &nostorage）：記憶體內雙向切換、轉向與換語皆不重跳不當機', JSON.stringify(st));
    await ctx.close();
  }

  // ===== 5. 核心端到端：手機 360/390 單點進手修、實際觸控拖音、雙向免重載切換、音訊／匯出一致、未編輯軌不動、錄音中切換無損 =====
  {
    const ctx = await browser.newContext(phoneOpts(390, 844));
    const page = await ctx.newPage();
    attachErrors(page, 'e2e-phone');
    await page.goto(url('zh-TW', '&loopback=1234'));
    await page.waitForSelector('#modeDlg[open]');
    // 選「完整介面」
    await page.tap('[data-mode-pick="full"]');
    await page.waitForFunction(() => window.__studio.mode === 'full');
    await page.evaluate(() => { window.__stayToken = 'no-reload-42'; });

    // 匯入伴奏、人聲 1（雙音 A4+抖音 / C5）、人聲 2（未編輯對照）
    await page.evaluate(async ([bkB64, v1B64, v2B64]) => {
      const s = window.__studio;
      const toFile = (b64, name) => new File([Uint8Array.from(atob(b64), c => c.charCodeAt(0))], name, {type: 'audio/wav'});
      await s.importFiles([toFile(bkB64, 'backing.wav')], 'backing', 0);
      await s.importFiles([toFile(v1B64, 'lead-phone.wav')], s.project.tracks[1].id, 24000);
      document.getElementById('btnAddVocal').click();
      await s.importFiles([toFile(v2B64, 'harmony-untouched.wav')], s.project.tracks[2].id, 48000);
    }, [Buffer.from(bkWav).toString('base64'), Buffer.from(v1Wav).toString('base64'), Buffer.from(v2Wav).toString('base64')]);
    await idle(page);

    const orig = await page.evaluate(async () => {
      const s = window.__studio;
      const [bk, v1, v2] = await Promise.all(s.project.tracks.map(t => s.fetchAudio(t.id)));
      return {v1Id: s.project.tracks[1].id, bk: Array.from(bk[0]), v1: Array.from(v1[0]), v2: Array.from(v2[0])};
    });

    // 單點人聲片段上的「♪ 修音」鈕進入手動修音（不靠雙擊）
    await page.tap(`.lane[data-track="${orig.v1Id}"] .clip-tune-btn`);
    await page.waitForSelector('#pitchEditor:not([hidden])');
    await page.waitForTimeout(250);
    const auditEdit390 = await auditFullPhone(page);
    check(!auditEdit390.length, '390×844 手機完整介面＋單點開啟手動修音：版面乾淨、切換鈕可達', auditEdit390.join('；'));

    // 實拖第一顆音符上升 +2 半音（觸控拖拉）
    const b1 = await page.evaluate(() => window.__studio.pitchEditor.noteBox('n1'));
    check(!!b1 && b1.width > 20, '手機鋼琴捲簾成功定位音符 1', JSON.stringify(b1));
    await page.mouse.move(b1.cx, b1.cy);
    await page.mouse.down();
    await page.mouse.move(b1.cx, b1.cy - b1.rowH * 2, {steps: 8});
    await page.mouse.up();
    await idle(page);

    // 確認切換鈕在修音中仍可見可按並截圖 390×844 與 360×800 與 844×390 橫放
    await page.screenshot({path: `${shots}/phone_full_pitch_390x844.png`});
    await page.setViewportSize({width: 360, height: 800});
    await page.waitForTimeout(200);
    const audit360 = await auditFullPhone(page);
    await page.screenshot({path: `${shots}/phone_full_pitch_360x800.png`});
    check(!audit360.length && !(await page.evaluate(() => document.getElementById('modeDlg').open)),
      '縮至 360×800 直式：版面無溢出無裁切且不重跳選擇窗', audit360.join('；'));

    await page.setViewportSize({width: 844, height: 390});
    await page.waitForTimeout(200);
    const auditLand = await auditFullPhone(page);
    await page.screenshot({path: `${shots}/phone_full_pitch_844x390.png`});
    check(!auditLand.length && !(await page.evaluate(() => document.getElementById('modeDlg').open)),
      '轉至 844×390 橫放：單排頂列、鋼琴捲簾可用、不重跳選擇窗', auditLand.join('；'));

    // 轉回 390×844，加效果器情境、調播放頭、測匯出對話框無裁切並下載完整介面 WAV
    await page.setViewportSize({width: 390, height: 844});
    await page.waitForTimeout(200);
    await page.tap('#tabFx');
    await page.tap('[data-preset="auto"]');
    await idle(page);
    await page.evaluate(() => { window.__studio.ui.pos = 48000; });

    await page.tap('#btnExport');
    await page.waitForSelector('#exportDlg[open]');
    const expAudit = await auditFullPhone(page);
    await page.screenshot({path: `${shots}/phone_full_export_390x844.png`});
    const [dlFull] = await Promise.all([page.waitForEvent('download'), page.tap('#exportGo')]);
    const wavFullBytes = new Uint8Array(readFileSync(await dlFull.path()));
    await page.tap('#exportClose');
    check(!expAudit.length && wavFullBytes.length > 100000, '390×844 完整介面匯出對話框可達且成功匯出 WAV', `${wavFullBytes.length} bytes`);

    // 確認渲染音高實際上升 +2 st，且伴奏與未編輯人聲 2 逐樣本不動
    const afterTune = await page.evaluate(async () => {
      const s = window.__studio;
      const [bk, v1, v2] = await Promise.all(s.project.tracks.map(t => s.fetchAudio(t.id)));
      return {
        shift: s.project.tracks[1].clips[0].tune?.notes?.[0]?.shift,
        undoLen: s.doc.undoList.length,
        pos: s.ui.pos,
        bk: Array.from(bk[0]), v1: Array.from(v1[0]), v2: Array.from(v2[0])
      };
    });
    const mOrig = medianMidi(Float32Array.from(orig.v1), Math.round(0.95 * R), Math.round(1.65 * R));
    const mAfter = medianMidi(Float32Array.from(afterTune.v1), Math.round(0.95 * R), Math.round(1.65 * R));
    let bkDiff = 0, v2Diff = 0;
    for (let i = 0; i < orig.bk.length; ++i) if (orig.bk[i] !== afterTune.bk[i]) ++bkDiff;
    for (let i = 0; i < orig.v2.length; ++i) if (orig.v2[i] !== afterTune.v2[i]) ++v2Diff;
    metrics.phonePitch = {shift: afterTune.shift, origMidi: +mOrig.toFixed(3), afterMidi: +mAfter.toFixed(3), deltaSt: +(mAfter - mOrig).toFixed(3), bkDiff, v2Diff};
    check(Math.abs(afterTune.shift - 2) < 0.15 && Math.abs((mAfter - mOrig) - 2) < 0.35 && bkDiff === 0 && v2Diff === 0,
      '手機觸控手修音高確實改變（+2 st）且伴奏／未編輯人聲 2 逐樣本不動', JSON.stringify(metrics.phonePitch));

    // 切到「手機簡化版」（不重載頁面！）
    await page.tap('#btnSwitchMode');
    await page.waitForFunction(() => window.__studio.mode === 'simple' && !!window.__studio.mob);
    await page.waitForTimeout(250);
    await page.screenshot({path: `${shots}/phone_simple_after_switch_390x844.png`});
    const inSimple = await page.evaluate(() => {
      const s = window.__studio;
      return {
        token: window.__stayToken,
        mode: s.mode,
        tracks: s.project.tracks.length,
        hasTune: !!s.project.tracks[1].clips[0].tune,
        shift: s.project.tracks[1].clips[0].tune?.notes?.[0]?.shift,
        preset: s.project.tracks[1].preset,
        pos: s.ui.pos,
        undoLen: s.doc.undoList.length,
        storedMode: localStorage.getItem('ss-ui-mode')
      };
    });
    check(inSimple.token === 'no-reload-42' && inSimple.mode === 'simple' && inSimple.tracks === 3
      && inSimple.hasTune && Math.abs(inSimple.shift - 2) < 0.15 && inSimple.preset === 'auto'
      && inSimple.pos === 48000 && inSimple.undoLen === afterTune.undoLen && inSimple.storedMode === 'simple',
      '完整介面 → 手機簡化版免重載：保留全部音軌、手修、效果、播放頭、復原堆疊並記住偏好', JSON.stringify(inSimple));

    // 在手機簡化版匯出 24-bit WAV：必須與完整介面匯出的 WAV 逐位元相同（保留隱藏的手動修音！）
    await page.tap('[data-act="export"]');
    await page.waitForSelector('[data-act="download"]', {timeout: 60000});
    const [dlSimple] = await Promise.all([page.waitForEvent('download'), page.tap('[data-act="download"]')]);
    const wavSimpleBytes = new Uint8Array(readFileSync(await dlSimple.path()));
    await page.tap('[data-act="sheet-close"]');
    const hashFull = sha256(wavFullBytes), hashSimple = sha256(wavSimpleBytes);
    metrics.exportParity = {hashFull, hashSimple, bitExact: hashFull === hashSimple, bytes: wavSimpleBytes.length};
    check(hashFull === hashSimple, '手機簡化版匯出 WAV 與完整介面匯出逐位元一致（完整保留隱藏手修）', `${hashFull.slice(0, 12)} == ${hashSimple.slice(0, 12)}`);

    // 切回「完整介面」（不重載頁面！）並確認復原／重做仍然生效
    await page.tap('[data-act="mode-full"]');
    await page.waitForFunction(() => window.__studio.mode === 'full');
    await page.waitForTimeout(200);
    const backFull = await page.evaluate(() => ({
      token: window.__stayToken,
      mode: window.__studio.mode,
      hasTune: !!window.__studio.project.tracks[1].clips[0].tune,
      badge: !!document.querySelector('.clip-tune-badge'),
      undoLen: window.__studio.doc.undoList.length,
      storedMode: localStorage.getItem('ss-ui-mode')
    }));
    await page.tap('#btnUndo');
    await page.waitForTimeout(100);
    const afterUndoPreset = await page.evaluate(() => window.__studio.project.tracks[1].preset);
    await page.tap('#btnRedo');
    await page.waitForTimeout(100);
    const afterRedoPreset = await page.evaluate(() => window.__studio.project.tracks[1].preset);
    check(backFull.token === 'no-reload-42' && backFull.hasTune && backFull.badge && backFull.storedMode === 'full'
      && afterUndoPreset === null && afterRedoPreset === 'auto',
      '手機簡化版 → 完整介面免重載：保留手修標記與復原／重做堆疊', JSON.stringify({backFull, afterUndoPreset, afterRedoPreset}));

    // 錄音中切換模式（無損測試）：Full 開始錄 → 切到 Simple → 在 Simple 停止 → 錄音完整保留！
    await page.evaluate(() => {
      const s = window.__studio;
      s.doc.change('prep-rec', p => { p.countIn = 0; p.metronome = false; p.tracks[2].arm = true; p.tracks[1].arm = false; });
      s.ui.pos = 0;
    });
    await page.tap('#btnRec');
    await page.waitForFunction(() => !!window.__studio.ui.rec, null, {timeout: 8000});
    await page.waitForTimeout(700);
    await page.tap('#btnSwitchMode');
    await page.waitForFunction(() => window.__studio.mode === 'simple' && !!window.__studio.ui.rec);
    await page.waitForSelector('.m-recbar');
    await page.waitForTimeout(700);
    await page.tap('.m-recbar [data-act="rec"]');
    await page.waitForFunction(() => !window.__studio.ui.rec, null, {timeout: 8000});
    const recCheck = await page.evaluate(() => {
      const s = window.__studio, c = s.project.tracks[2].clips[0];
      const pcm = c ? s.engine.sources.get(c.source)?.[0] : null;
      let pk = 0; if (pcm) for (const v of pcm) pk = Math.max(pk, Math.abs(v));
      return {hasClip: !!c, sec: c ? +(c.length / 48000).toFixed(2) : 0, peak: +pk.toFixed(3)};
    });
    check(recCheck.hasClip && recCheck.sec > 1.0 && recCheck.peak > 0.01,
      '錄音中從完整介面切到手機簡化版再停止：錄音全程不中斷、無遺失', JSON.stringify(recCheck));

    await ctx.close();
  }

  // ===== 6. 真實持久瀏覽器設定檔：關閉重開後記憶偏好（與草稿、語言分離） =====
  await browser.close();
  browser = null;

  const pCtx = await pw.chromium.launchPersistentContext(profileDir, {
    executablePath: EDGE,
    headless: true,
    ...phoneOpts(390, 844),
    args: ['--headless=new', '--mute-audio', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required']
  });
  try {
    const p1 = await pCtx.newPage();
    attachErrors(p1, 'persist-1');
    await p1.goto(url('zh-TW'));
    await p1.waitForSelector('#modeDlg[open]');
    await p1.tap('[data-mode-pick="full"]');
    await p1.waitForFunction(() => window.__studio.mode === 'full');
    await p1.selectOption('#langSel', 'ja');
    await p1.waitForTimeout(150);
    const keys1 = await p1.evaluate(() => ({mode: localStorage.getItem('ss-ui-mode'), lang: localStorage.getItem('ss-lang')}));
    await pCtx.close();

    // 同一瀏覽器設定檔重開
    const pCtx2 = await pw.chromium.launchPersistentContext(profileDir, {
      executablePath: EDGE,
      headless: true,
      ...phoneOpts(390, 844),
      args: ['--headless=new', '--mute-audio']
    });
    try {
      const p2 = await pCtx2.newPage();
      attachErrors(p2, 'persist-2');
      await p2.goto(baseUrl + '?mute'); // 不帶 ?lang，驗證記憶語言與模式獨立恢復
      await p2.waitForFunction(() => window.__studio);
      await p2.waitForTimeout(250);
      const reopened = await p2.evaluate(() => ({
        mode: window.__studio.mode,
        dlgOpen: document.getElementById('modeDlg').open,
        lang: document.documentElement.lang,
        storedMode: localStorage.getItem('ss-ui-mode'),
        storedLang: localStorage.getItem('ss-lang')
      }));
      check(keys1.mode === 'full' && keys1.lang === 'ja'
        && reopened.mode === 'full' && !reopened.dlgOpen && reopened.lang === 'ja'
        && reopened.storedMode === 'full' && reopened.storedLang === 'ja',
        '同一瀏覽器關閉重開：記憶完整介面偏好且不重跳選擇窗（與語言、草稿分離儲存）', JSON.stringify({keys1, reopened}));
    } finally { await pCtx2.close(); }
  } catch (e) {
    try { await pCtx.close(); } catch {}
    throw e;
  }

  check(!errors.length, '全程零程式／主控台錯誤', errors.slice(0, 4).join(' | '));
} finally {
  if (browser) try { await browser.close(); } catch {}
  srv.close();
  rmSync(profileDir, {recursive: true, force: true});
  try { if (readFileSync(LOCK, 'utf8') === String(process.pid)) rmSync(LOCK, {force: true}); } catch {}
}

writeFileSync(reportPath, JSON.stringify({metrics, results}, null, 2));
const bad = results.filter(r => !r.ok);
console.log(`\n手機模式選擇與切換實測 ${results.length - bad.length}/${results.length} 過`);
process.exitCode = bad.length ? 1 : 0;
