// SPDX-License-Identifier: AGPL-3.0-only
// 真實無頭靜音瀏覽器（Edge）手動逐音修音端到端實測：
// 實點、實拖、實測渲染後音訊樣本（授權本機示範人聲 demo.mp3 + 可控非音樂性測試音訊）、
// 驗證音高方向與幅度、時間與時長、邊界與靜音、未編輯軌不動、無操作旁通、復原回原音、重開與匯出一致性、桌機與多語版面。
import {writeFileSync, mkdirSync, readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {launch} from './browser-lib.mjs';
import {wav24, readWav24} from '../src/core/wav.mjs';
import {trackPitch, midiToHz} from '../src/core/tune.mjs';

const dist = resolve('web-studio/dist');
const shots = resolve(process.env.SHOTS ?? 'web-studio/dist/shots-tune');
mkdirSync(shots, {recursive: true});

const url = (lang = 'zh-TW', q = '') => `${pathToFileURL(resolve(dist, 'index.html')).href}?mute&lang=${lang}${q}`;
const R = 48000;
const results = [];
const metrics = {};
const check = (ok, what, detail = '') => {
  results.push({ok: !!ok, what, detail});
  console.log(`${ok ? '✔' : '✖'} ${what}${detail ? ` — ${detail}` : ''}`);
};

function synthTone(specs, totalSec = 3.0) {
  const n = Math.round(totalSec * R), x = new Float32Array(n);
  for (const sp of specs) {
    const s0 = Math.round(sp.start * R), s1 = Math.round(sp.end * R), fade = Math.round(0.015 * R);
    let ph = 0;
    for (let i = s0; i < s1 && i < n; ++i) {
      const t = (i - s0) / R;
      const vib = sp.vibDepth ? sp.vibDepth * Math.sin(2 * Math.PI * (sp.vibHz ?? 5.5) * t) : 0;
      const hz = midiToHz(sp.midi + vib);
      ph += 2 * Math.PI * hz / R;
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
  return {med: v.length ? v[v.length >> 1] : 0, span: v.length > 4 ? v[Math.floor(v.length * 0.9)] - v[Math.floor(v.length * 0.1)] : 0, count: v.length};
}
function onset(arr, s0, s1, thr = 0.05) {
  for (let i = Math.max(0, s0); i < Math.min(arr.length, s1); ++i) if (Math.abs(arr[i]) >= thr) return i;
  return -1;
}
function rms(arr, s0, s1) {
  let s = 0;
  for (let i = Math.max(0, s0); i < Math.min(arr.length, s1); ++i) s += arr[i] * arr[i];
  return Math.sqrt(s / Math.max(1, s1 - s0));
}

const bkAudio = [synthTone([{start: 0.1, end: 3.4, midi: 57}], 3.6), synthTone([{start: 0.1, end: 3.4, midi: 60}], 3.6)];
const v1Audio = synthTone([
  {start: 0.35, end: 1.25, midi: 69, vibDepth: 0.35, vibHz: 5.5}, // A4 with vibrato
  {start: 1.55, end: 2.35, midi: 72}                               // C5 steady
], 2.8);
const v2Audio = synthTone([{start: 0.4, end: 1.6, midi: 64}], 2.2);

const bkWav = wav24(bkAudio, R).bytes;
const v1Wav = wav24([v1Audio], R).bytes;
const v2Wav = wav24([v2Audio], R).bytes;
const demoMp3 = readFileSync(resolve('web/app/art/demo.mp3'));

const browser = await launch();
try {
  const ctx = await browser.newContext({viewport: {width: 1440, height: 900}, acceptDownloads: true});
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });

  await page.goto(url('zh-TW'));
  await page.waitForFunction(() => window.__studio);

  // 1. 匯入伴奏、人聲 1（可控雙音＋抖音＋靜音）、人聲 2（未編輯對照軌）
  await page.evaluate(async ([bkB64, v1B64, v2B64]) => {
    const s = window.__studio;
    const toFile = (b64, name) => new File([Uint8Array.from(atob(b64), c => c.charCodeAt(0))], name, {type: 'audio/wav'});
    await s.importFiles([toFile(bkB64, 'backing.wav')], 'backing', 0);
    await s.importFiles([toFile(v1B64, 'lead-fixture.wav')], s.project.tracks[1].id, 24000);
    document.getElementById('btnAddVocal').click();
    await s.importFiles([toFile(v2B64, 'harmony-unedited.wav')], s.project.tracks[2].id, 48000);
  }, [Buffer.from(bkWav).toString('base64'), Buffer.from(v1Wav).toString('base64'), Buffer.from(v2Wav).toString('base64')]);

  const idle = async () => {
    await page.waitForTimeout(300);
    await page.waitForFunction(() => {
      const s = window.__studio;
      return s.project.tracks.every(t => !s.engine.jobs.has(t.id) && s.engine.result(t.id));
    }, null, {timeout: 60000});
  };
  await idle();

  // 記錄未編輯前的各軌實際音訊（供後續未編輯軌不動、無操作旁通、復原回原音驗證）
  const origAudio = await page.evaluate(async () => {
    const s = window.__studio;
    const [bk, v1, v2] = await Promise.all(s.project.tracks.map(t => s.fetchAudio(t.id)));
    return {
      v1Id: s.project.tracks[1].id,
      v2Id: s.project.tracks[2].id,
      clipId: s.project.tracks[1].clips[0].id,
      bk: Array.from(bk[0]),
      v1: Array.from(v1[0]),
      v2: Array.from(v2[0])
    };
  });

  // 2. 在時間軸上點兩下人聲 1 片段 → 開啟下方手動修音面板
  const clipLoc = page.locator(`.lane[data-track="${origAudio.v1Id}"] .clip`).first();
  await clipLoc.dblclick();
  await page.waitForSelector('#pitchEditor:not([hidden])');
  const openState = await page.evaluate(() => ({
    mode: window.__studio.ui.rackMode,
    tabSel: document.getElementById('tabTune').getAttribute('aria-selected'),
    clipTunePresent: !!window.__studio.project.tracks[1].clips[0].tune
  }));
  check(openState.mode === 'tune' && openState.tabSel === 'true' && !openState.clipTunePresent,
    '點兩下人聲片段開啟手動修音（僅開啟不弄髒專案）', JSON.stringify(openState));
  await page.screenshot({path: `${shots}/1_pitch_open_1440_zhTW.png`});

  // 3. 真的滑鼠垂直往上拖第一顆音符（+2 半音）
  const box1 = await page.evaluate(() => window.__studio.pitchEditor.noteBox('n1'));
  check(!!box1 && box1.width > 30, '鋼琴捲簾成功畫出音符 1 座標', JSON.stringify(box1));
  await page.mouse.move(box1.cx, box1.cy);
  await page.mouse.down();
  await page.mouse.move(box1.cx, box1.cy - box1.rowH * 2, {steps: 8});
  await page.mouse.up();
  await idle();

  const afterUp = await page.evaluate(async () => {
    const s = window.__studio, c = s.project.tracks[1].clips[0];
    const [bk, v1, v2] = await Promise.all(s.project.tracks.map(t => s.fetchAudio(t.id)));
    return {
      shift: c.tune?.notes?.[0]?.shift,
      badge: !!document.querySelector('.clip-tune-badge'),
      v1: Array.from(v1[0]),
      bk: Array.from(bk[0]),
      v2: Array.from(v2[0])
    };
  });
  const v1UpArr = Float32Array.from(afterUp.v1);
  const v1OrigArr = Float32Array.from(origAudio.v1);
  // 片段從 at=24000 開始，音符 1 在 0.35..1.25s → 時間軸 0.85..1.75s
  const m1Orig = medianMidi(v1OrigArr, Math.round(0.95 * R), Math.round(1.65 * R));
  const m1Up = medianMidi(v1UpArr, Math.round(0.95 * R), Math.round(1.65 * R));
  const m2Orig = medianMidi(v1OrigArr, Math.round(2.15 * R), Math.round(2.75 * R));
  const m2After = medianMidi(v1UpArr, Math.round(2.15 * R), Math.round(2.75 * R));
  const pitchDeltaUp = m1Up.med - m1Orig.med;
  metrics.pitchUp = {requestedShift: afterUp.shift, origMidi: +m1Orig.med.toFixed(3), afterMidi: +m1Up.med.toFixed(3), deltaSt: +pitchDeltaUp.toFixed(3), vibSpanOrig: +m1Orig.span.toFixed(3), vibSpanAfter: +m1Up.span.toFixed(3)};
  check(Math.abs(afterUp.shift - 2) < 0.1 && Math.abs(pitchDeltaUp - 2) < 0.20 && m1Up.span > m1Orig.span * 0.7 && afterUp.badge,
    '垂直拖拉升調：實際音高往上升 +2 st 且保留抖音、時間軸出現已修音標記', JSON.stringify(metrics.pitchUp));
  check(Math.abs(m2After.med - m2Orig.med) < 0.05,
    '未動到的音符 2 音高不受影響', `原 ${m2Orig.med.toFixed(3)} → 後 ${m2After.med.toFixed(3)}`);
  check(rms(v1UpArr, 0, Math.round(0.75 * R)) === 0, '靜音前段保持精確 0');

  // 檢查未編輯軌（伴奏與人聲 2）逐樣本完全未變
  let bkDiff = 0, v2Diff = 0;
  for (let i = 0; i < origAudio.bk.length; ++i) if (origAudio.bk[i] !== afterUp.bk[i]) ++bkDiff;
  for (let i = 0; i < origAudio.v2.length; ++i) if (origAudio.v2[i] !== afterUp.v2[i]) ++v2Diff;
  check(bkDiff === 0 && v2Diff === 0, '伴奏與未編輯人聲軌逐樣本完全不動', `bkDiff=${bkDiff}, v2Diff=${v2Diff}`);

  // 4. 真的滑鼠水平拖拉第二顆音符往右移（時間位移）
  const box2 = await page.evaluate(() => window.__studio.pitchEditor.noteBox('n2'));
  const n2Before = await page.evaluate(() => ({...window.__studio.project.tracks[1].clips[0].tune.notes[1]}));
  const movePx = Math.round(box2.pxPerSec * 0.12); // +120 ms
  await page.mouse.move(box2.cx, box2.cy);
  await page.mouse.down();
  await page.mouse.move(box2.cx + movePx, box2.cy, {steps: 8});
  await page.mouse.up();
  await idle();
  const afterMove = await page.evaluate(async () => {
    const s = window.__studio, c = s.project.tracks[1].clips[0];
    const v1 = await s.fetchAudio(s.project.tracks[1].id);
    return {n2: c.tune.notes[1], v1: Array.from(v1[0])};
  });
  const oBefore = onset(v1OrigArr, Math.round(1.90 * R), Math.round(2.40 * R));
  const oAfter = onset(Float32Array.from(afterMove.v1), Math.round(1.90 * R), Math.round(2.60 * R));
  const movedSamples = afterMove.n2.start - n2Before.start;
  metrics.timingMove = {movedSamples, movedMs: +(movedSamples / R * 1000).toFixed(1), acousticOnsetDeltaMs: +((oAfter - oBefore) / R * 1000).toFixed(1)};
  check(movedSamples > 3000 && Math.abs((oAfter - oBefore) - movedSamples) <= 180,
    '水平拖拉移拍：實際音訊起音位移與編輯量吻合', JSON.stringify(metrics.timingMove));

  // 5. 真的滑鼠拖拉音符 1 右邊把手伸縮時長
  const box1b = await page.evaluate(() => window.__studio.pitchEditor.noteBox('n1'));
  const n1Len0 = await page.evaluate(() => { const n = window.__studio.project.tracks[1].clips[0].tune.notes[0]; return n.end - n.start; });
  await page.mouse.move(box1b.x + box1b.width - 2, box1b.cy);
  await page.mouse.down();
  await page.mouse.move(box1b.x + box1b.width + Math.round(box1b.pxPerSec * 0.16), box1b.cy, {steps: 8});
  await page.mouse.up();
  await idle();
  const n1Len1 = await page.evaluate(() => { const n = window.__studio.project.tracks[1].clips[0].tune.notes[0]; return n.end - n.start; });
  metrics.resize = {beforeMs: +(n1Len0 / R * 1000).toFixed(1), afterMs: +(n1Len1 / R * 1000).toFixed(1)};
  check(n1Len1 > n1Len0 + 3000, '拖拉音符邊緣伸縮長度生效', JSON.stringify(metrics.resize));

  // 6. 切音（點切音鈕再點音符 1 中段）＋合併（點合併鈕）
  await page.click('[data-pe="split"]');
  const box1c = await page.evaluate(() => window.__studio.pitchEditor.noteBox('n1'));
  await page.mouse.click(box1c.cx, box1c.cy);
  await idle();
  const afterSplit = await page.evaluate(() => window.__studio.project.tracks[1].clips[0].tune.notes.length);
  check(afterSplit === 3, '切音工具實際點擊切開音符', `notes=${afterSplit}`);
  await page.click('[data-pe="select"]');
  await page.screenshot({path: `${shots}/2_pitch_edited_1440_zhTW.png`});

  // 選取第一半音並合併回第二半音
  const splitBox0 = await page.evaluate(() => window.__studio.pitchEditor.noteBox('n1'));
  await page.mouse.click(splitBox0.cx, splitBox0.cy);
  await page.click('[data-pe="merge"]');
  await idle();
  const afterMerge = await page.evaluate(() => window.__studio.project.tracks[1].clips[0].tune.notes.length);
  check(afterMerge === 2, '合併按鈕將相鄰音符重新合併', `notes=${afterMerge}`);

  // 7. 原音對照（A/B）＋切換回效果鏈不掉修音＋再切回手動修音
  await page.click('[data-pe="compare"]');
  await page.waitForTimeout(250);
  const cmpOn = await page.evaluate(() => ({cmp: window.__studio.ui.tuneCompare, pressed: document.querySelector('[data-pe="compare"]').getAttribute('aria-pressed')}));
  check(cmpOn.cmp && cmpOn.pressed === 'true', '原音對照切換正常開啟', JSON.stringify(cmpOn));
  await page.click('[data-pe="compare"]');

  await page.click('#tabFx');
  await page.click('[data-preset="auto"]');
  await idle();
  await page.screenshot({path: `${shots}/3_fx_with_badge_1440_zhTW.png`});
  const keepAfterFx = await page.evaluate(() => !!window.__studio.project.tracks[1].clips[0].tune && window.__studio.project.tracks[1].chain.length === 6);
  check(keepAfterFx, '切回效果鏈套用情境，手動修音完整保留不遺失');

  // 8. 播放預覽（AudioWorklet）與實際匯出 24-bit WAV 逐樣本一致（無重複處理）
  const parity = await page.evaluate(async () => {
    const s = window.__studio, p = s.project;
    const ex = await s.engine.exportMix(p);
    const off = new OfflineAudioContext(2, ex.frames + 48000, 48000);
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
    let bad = 0;
    for (let i = 0; i < ex.frames; ++i) if (L[ctx0 + i] !== ex.L[i] || R[ctx0 + i] !== ex.R[i]) ++bad;
    return {bad, frames: ex.frames, L: Array.from(ex.L.subarray(0, Math.min(ex.frames, 192000)))};
  });
  await page.click('#btnExport');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#exportGo')]);
  const wav = readWav24(new Uint8Array(readFileSync(await dl.path())));
  await page.click('#exportClose');
  let maxWavDiff = 0;
  for (let i = 0; i < parity.L.length; ++i) maxWavDiff = Math.max(maxWavDiff, Math.abs(wav.channels[0][i] - parity.L[i]));
  metrics.parity = {workletMismatchSamples: parity.bad, wavMaxDiff: +maxWavDiff.toExponential(2), frames: parity.frames};
  check(parity.bad === 0 && maxWavDiff <= 1 / 8388608, '實際預覽（AudioWorklet）與下載 24-bit WAV 逐樣本一致', JSON.stringify(metrics.parity));

  // 9. 重新整理重開草稿 → 手動修音與匯出仍完全一致
  await page.waitForTimeout(1000);
  const preReloadJson = await page.evaluate(() => JSON.stringify(window.__studio.project));
  await page.reload();
  await page.waitForFunction(() => window.__studio);
  await idle();
  const postReload = await page.evaluate(async () => {
    const s = window.__studio, ex = await s.engine.exportMix(s.project);
    return {json: JSON.stringify(s.project), L: Array.from(ex.L.subarray(0, Math.min(ex.frames, 192000)))};
  });
  let reloadDiff = 0, reloadMax = 0, reloadFirst = -1;
  for (let i = 0; i < parity.L.length; ++i) {
    const d = Math.abs(postReload.L[i] - parity.L[i]);
    if (d > 0) { ++reloadDiff; if (d > reloadMax) reloadMax = d; if (reloadFirst < 0) reloadFirst = i; }
  }
  check(postReload.json === preReloadJson && reloadDiff === 0, '重開草稿後手動修音與匯出逐樣本一致',
    `jsonSame=${postReload.json === preReloadJson}, reloadDiff=${reloadDiff}, max=${reloadMax.toExponential(2)}, first=${reloadFirst}`);

  // 10. 全部重設與復原回原音（把工具鏈清掉比對乾聲逐樣本還原）
  await page.locator(`.lane[data-track="${origAudio.v1Id}"] .clip`).first().dblclick();
  await page.waitForSelector('#pitchEditor:not([hidden])');
  await page.evaluate(() => { window.__studio.doc.change('clear-fx', p => { p.tracks[1].chain = []; p.tracks[1].preset = null; }); });
  await page.click('[data-pe="resetAll"]');
  await idle();
  const resetDiff = await page.evaluate(async origV1 => {
    const s = window.__studio, v1 = await s.fetchAudio(s.project.tracks[1].id);
    let diff = 0;
    for (let i = 0; i < origV1.length; ++i) if (v1[0][i] !== origV1[i]) ++diff;
    return {diff, hasTune: !!s.project.tracks[1].clips[0].tune};
  }, origAudio.v1);
  check(resetDiff.diff === 0 && !resetDiff.hasTune, '全部重設後逐樣本還原為未修原音', JSON.stringify(resetDiff));

  // 11. 授權本機示範人聲（demo.mp3, VocalSet CC BY 4.0）實測
  const pDemo = await ctx.newPage();
  pDemo.on('pageerror', e => errors.push(`demo: ${e.message}`));
  await pDemo.goto(url('zh-TW', '&nostorage'));
  await pDemo.waitForFunction(() => window.__studio);
  await pDemo.evaluate(async b64 => {
    const s = window.__studio;
    const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    await s.importFiles([new File([bytes], 'demo-vocal.mp3', {type: 'audio/mpeg'})], s.project.tracks[1].id, 0);
  }, demoMp3.toString('base64'));
  await pDemo.waitForFunction(() => window.__studio.project.tracks[1].clips.length === 1);
  await pDemo.locator('.lane').nth(1).locator('.clip').first().dblclick();
  await pDemo.waitForSelector('#pitchEditor:not([hidden])');
  await pDemo.waitForTimeout(200);
  const demoInfo = await pDemo.evaluate(async () => {
    const s = window.__studio, c = s.project.tracks[1].clips[0], src = s.engine.sources.get(c.source);
    const before = await s.fetchAudio(s.project.tracks[1].id);
    // 找最長的一顆音符
    let bestId = null, bestLen = 0, totalNotes = 0;
    for (let k = 1; k <= 80; ++k) {
      const b = s.pitchEditor.noteBox(`n${k}`);
      if (!b) continue;
      ++totalNotes;
      if (b.width > bestLen) { bestLen = b.width; bestId = `n${k}`; }
    }
    return {totalNotes, bestId, box: bestId ? s.pitchEditor.noteBox(bestId) : null, len: src[0].length, before: Array.from(before[0])};
  });
  check(demoInfo.totalNotes >= 3 && !!demoInfo.box, '授權示範人聲 demo.mp3 實際偵測出多顆音符', `notes=${demoInfo.totalNotes}, best=${demoInfo.bestId}`);
  // 實拖該音符往下降 -2 半音
  await pDemo.mouse.move(demoInfo.box.cx, demoInfo.box.cy);
  await pDemo.mouse.down();
  await pDemo.mouse.move(demoInfo.box.cx, demoInfo.box.cy + demoInfo.box.rowH * 2, {steps: 8});
  await pDemo.mouse.up();
  await pDemo.waitForTimeout(500);
  await pDemo.waitForFunction(() => !window.__studio.engine.jobs.has(window.__studio.project.tracks[1].id));
  await pDemo.screenshot({path: `${shots}/4_demo_vocal_1440_zhTW.png`});
  const demoAfter = await pDemo.evaluate(async bestId => {
    const s = window.__studio, c = s.project.tracks[1].clips[0];
    const n = c.tune?.notes?.find(x => x.id === bestId);
    const after = await s.fetchAudio(s.project.tracks[1].id);
    let bad = 0, pk = 0;
    for (const v of after[0]) { if (!Number.isFinite(v)) ++bad; const a = Math.abs(v); if (a > pk) pk = a; }
    return {n, bad, pk, after: Array.from(after[0])};
  }, demoInfo.bestId);
  const dPad = Math.min(2400, Math.floor((demoAfter.n.srcEnd - demoAfter.n.srcStart) * 0.18));
  const dm0 = medianMidi(Float32Array.from(demoInfo.before), demoAfter.n.srcStart + dPad, demoAfter.n.srcEnd - dPad);
  const dm1 = medianMidi(Float32Array.from(demoAfter.after), demoAfter.n.start + dPad, demoAfter.n.end - dPad);
  metrics.demoVocal = {notes: demoInfo.totalNotes, editedId: demoInfo.bestId, requestedShift: demoAfter.n.shift, origMidi: +dm0.med.toFixed(3), afterMidi: +dm1.med.toFixed(3), deltaSt: +(dm1.med - dm0.med).toFixed(3), peak: +demoAfter.pk.toFixed(3), nanCount: demoAfter.bad};
  check(demoAfter.bad === 0 && demoAfter.pk > 0.05 && demoAfter.pk <= 1.2 && Math.abs((dm1.med - dm0.med) - demoAfter.n.shift) < 0.40,
    '授權示範人聲 demo.mp3 實拖降調：方向與幅度正確、無 NaN、無破音', JSON.stringify(metrics.demoVocal));
  await pDemo.close();

  // 12. 1280×720 筆電寬度＋英文介面版面健檢（不溢出、不重疊、工具列可操作）
  const p1280 = await browser.newContext({viewport: {width: 1280, height: 720}});
  const pg = await p1280.newPage();
  pg.on('pageerror', e => errors.push(`1280: ${e.message}`));
  await pg.goto(url('en', '&nostorage'));
  await pg.waitForFunction(() => window.__studio);
  await pg.evaluate(async b64 => {
    const s = window.__studio;
    const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    await s.importFiles([new File([bytes], 'demo-vocal.mp3', {type: 'audio/mpeg'})], s.project.tracks[1].id, 0);
  }, demoMp3.toString('base64'));
  await pg.waitForFunction(() => window.__studio.project.tracks[1].clips.length === 1);
  await pg.click('#tabTune');
  await pg.waitForSelector('#pitchEditor:not([hidden])');
  await pg.waitForTimeout(200);
  const layout1280 = await pg.evaluate(() => {
    const de = document.documentElement;
    const bar = document.querySelector('.pe-bar');
    const cv = document.getElementById('peCanvas').getBoundingClientRect();
    return {overflowX: de.scrollWidth > de.clientWidth, barOverflow: bar.scrollWidth > bar.clientWidth + 1, canvasH: Math.round(cv.height), canvasW: Math.round(cv.width)};
  });
  await pg.screenshot({path: `${shots}/5_pitch_1280_en.png`});
  check(!layout1280.overflowX && layout1280.canvasH >= 200 && layout1280.canvasW >= 800,
    '1280×720 英文版面：無水平溢出、鋼琴捲簾高度充裕', JSON.stringify(layout1280));
  await p1280.close();

  check(!errors.length, '全程無任何主控台／執行期錯誤', errors.join(' | ').slice(0, 400));
} finally {
  await browser.close();
}

writeFileSync(resolve(dist, 'tune-browser-report.json'), JSON.stringify({metrics, results}, null, 2));
const failed = results.filter(r => !r.ok);
console.log(`\n手動修音瀏覽器實測 ${results.length - failed.length}/${results.length} 過`);
process.exitCode = failed.length ? 1 : 0;
