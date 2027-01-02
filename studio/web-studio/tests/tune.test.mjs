// SPDX-License-Identifier: AGPL-3.0-only
// 手動逐音修音核心與專案整合驗證：
// 覆蓋：音高方向與幅度、抖音／滑音／子音保留、水平位移與長短伸縮、切音／合併、
// 靜音與邊界無爆音、未編輯軌逐樣本不動、無操作旁通、復原回原音、移動／修剪／重開保留、與匯出一致性。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {
  trackPitch, segmentNotes, analyzeSource, renderClipTune, hasActiveTune,
  hzToMidi, midiToHz, checkTune
} from '../src/core/tune.mjs';
import {emptyProject, check, migrate, track} from '../src/core/project.mjs';
import * as E from '../src/core/edit.mjs';
import {Doc} from '../src/core/doc.mjs';
import {DraftStore, MemoryKV} from '../src/core/draft.mjs';
import {assemble} from '../src/core/timeline.mjs';
import {Engine} from '../src/core/engine.mjs';
import {nodeRenderer, sink, same} from './helpers.mjs';
import {readWav24} from '../src/core/wav.mjs';

const R = 48000;

// 產生精確可控的非音樂性測試音訊（含諧波、可選抖音與前後靜音）。
function synthTone(specs, rate = R, totalSec = 2.6) {
  const n = Math.round(totalSec * rate);
  const x = new Float32Array(n);
  for (const sp of specs) {
    const s0 = Math.round(sp.start * rate), s1 = Math.round(sp.end * rate);
    const fade = Math.round(0.015 * rate);
    let ph = 0;
    for (let i = s0; i < s1 && i < n; ++i) {
      const t = (i - s0) / rate;
      const vib = sp.vibDepth ? sp.vibDepth * Math.sin(2 * Math.PI * (sp.vibHz ?? 5.5) * t) : 0;
      const slide = sp.endMidi !== undefined ? (sp.endMidi - sp.midi) * ((i - s0) / Math.max(1, s1 - s0)) : 0;
      const hz = midiToHz(sp.midi + slide + vib);
      ph += 2 * Math.PI * hz / rate;
      const env = Math.min(1, (i - s0) / fade, (s1 - 1 - i) / fade);
      x[i] += 0.32 * env * (Math.sin(ph) + 0.45 * Math.sin(2 * ph) + 0.2 * Math.sin(3 * ph));
    }
  }
  return x;
}

// 產生子音（高頻無聲氣音）＋母音測試片段
function synthConsonantVowel(rate = R) {
  const n = Math.round(1.6 * rate), x = new Float32Array(n);
  let seed = 12345;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed / 2147483647) * 2 - 1; };
  // 0.20s–0.32s 高通無聲子音 /s/
  const c0 = Math.round(0.20 * rate), c1 = Math.round(0.32 * rate);
  let prev = 0;
  for (let i = c0; i < c1; ++i) {
    const w = rnd();
    const hp = w - 0.88 * prev; prev = w;
    const env = Math.min(1, (i - c0) / 300, (c1 - 1 - i) / 300);
    x[i] = 0.14 * env * hp;
  }
  // 0.33s–1.25s 穩定母音 A4 (440 Hz)
  const v0 = Math.round(0.33 * rate), v1 = Math.round(1.25 * rate);
  for (let i = v0; i < v1; ++i) {
    const ph = 2 * Math.PI * 440 * (i - v0) / rate;
    const env = Math.min(1, (i - v0) / 600, (v1 - 1 - i) / 600);
    x[i] += 0.32 * env * (Math.sin(ph) + 0.4 * Math.sin(2 * ph) + 0.18 * Math.sin(3 * ph));
  }
  return x;
}

function medianMidiIn(mono, s0, s1, rate = R) {
  const tr = trackPitch(mono.subarray(s0, s1), rate);
  const vals = [];
  for (let i = 0; i < tr.count; ++i) if (tr.midi[i] > 0) vals.push(tr.midi[i]);
  vals.sort((a, b) => a - b);
  return vals.length ? vals[vals.length >> 1] : 0;
}

function rmsWindow(arr, s0, s1) {
  let s = 0;
  const a = Math.max(0, s0), b = Math.min(arr.length, s1);
  for (let i = a; i < b; ++i) s += arr[i] * arr[i];
  return Math.sqrt(s / Math.max(1, b - a));
}

function onsetFrame(arr, s0, s1, thresh = 0.05) {
  for (let i = Math.max(0, s0); i < Math.min(arr.length, s1); ++i) {
    if (Math.abs(arr[i]) >= thresh) return i;
  }
  return -1;
}

test('音高追蹤、分段與手動升降調：方向與幅度精準、靜音維持 0、未改音符逐樣本不動', () => {
  // 兩顆可控音：A4 (69, 0.25–1.05s) 與 C5 (72, 1.35–2.15s)，前後與中間留靜音
  const x = synthTone([
    {start: 0.25, end: 1.05, midi: 69},
    {start: 1.35, end: 2.15, midi: 72}
  ], R, 2.5);
  const an = analyzeSource([x], R);
  assert.equal(an.notes.length, 2, `應偵測到 2 顆音，實際 ${an.notes.length}`);
  assert.ok(Math.abs(an.notes[0].origPitch - 69) < 0.06, `第一音原音高 ${an.notes[0].origPitch}`);
  assert.ok(Math.abs(an.notes[1].origPitch - 72) < 0.06, `第二音原音高 ${an.notes[1].origPitch}`);

  // 無編輯旁通：逐樣本與原音完全相同
  const noopTune = {notes: an.notes.map(n => ({...n}))};
  assert.equal(hasActiveTune(noopTune), false);
  const [noopOut] = renderClipTune([x], noopTune, R);
  assert.equal(same(noopOut, x), '', '無編輯必須逐樣本旁通');

  // 第一音升 +2 半音（69→71）、第二音不動
  const upTune = {notes: an.notes.map((n, i) => ({...n, shift: i === 0 ? 2 : 0}))};
  const [upOut] = renderClipTune([x], upTune, R);
  const mUp = medianMidiIn(upOut, Math.round(0.32 * R), Math.round(0.98 * R));
  const mUnchanged = medianMidiIn(upOut, Math.round(1.42 * R), Math.round(2.08 * R));
  assert.ok(Math.abs(mUp - 71) < 0.12, `升 +2 st 應近 71.0，實測 ${mUp.toFixed(3)}`);
  assert.ok(Math.abs(mUnchanged - 72) < 0.06, `未編輯第二音應仍為 72.0，實測 ${mUnchanged.toFixed(3)}`);
  // 未編輯第二音內核逐樣本完全一致
  assert.equal(same(upOut.subarray(an.notes[1].srcStart, an.notes[1].srcEnd), x.subarray(an.notes[1].srcStart, an.notes[1].srcEnd)), '', '未編輯音符應逐樣本相同');
  // 靜音段必須完全保持 0，無雜訊或 DC 漂移
  assert.equal(rmsWindow(upOut, 0, Math.round(0.18 * R)), 0, '開頭靜音應維持 0');
  assert.equal(rmsWindow(upOut, Math.round(2.25 * R), upOut.length), 0, '結尾靜音應維持 0');

  // 第一音降 -3 半音（69→66）
  const dnTune = {notes: an.notes.map((n, i) => ({...n, shift: i === 0 ? -3 : 0}))};
  const [dnOut] = renderClipTune([x], dnTune, R);
  const mDn = medianMidiIn(dnOut, Math.round(0.32 * R), Math.round(0.98 * R));
  assert.ok(Math.abs(mDn - 66) < 0.12, `降 -3 st 應近 66.0，實測 ${mDn.toFixed(3)}`);
});

test('保留抖音、滑音與子音：移調後抖音幅度不壓平、滑音斜率保留、無聲子音不變形', () => {
  // 1. 抖音音：±0.45 st @ 5.5 Hz，整顆升 +2 st
  const vib = synthTone([{start: 0.2, end: 1.4, midi: 69, vibDepth: 0.45, vibHz: 5.5}], R, 1.6);
  const anV = analyzeSource([vib], R);
  assert.equal(anV.notes.length, 1, '抖音長音不該碎成多顆');
  const tuneV = {notes: [{...anV.notes[0], shift: 2}]};
  const [outV] = renderClipTune([vib], tuneV, R);
  const trOrig = trackPitch(vib.subarray(Math.round(0.35 * R), Math.round(1.25 * R)), R);
  const trEdit = trackPitch(outV.subarray(Math.round(0.35 * R), Math.round(1.25 * R)), R);
  const spanOf = tr => {
    const v = []; for (let i = 0; i < tr.count; ++i) if (tr.midi[i] > 0) v.push(tr.midi[i]);
    v.sort((a, b) => a - b);
    return {med: v[v.length >> 1], p90p10: v[Math.floor(v.length * 0.9)] - v[Math.floor(v.length * 0.1)]};
  };
  const s0 = spanOf(trOrig), s1 = spanOf(trEdit);
  assert.ok(Math.abs((s1.med - s0.med) - 2) < 0.15, `抖音中位音高偏移 ${(s1.med - s0.med).toFixed(3)} st`);
  assert.ok(s1.p90p10 > s0.p90p10 * 0.72, `抖音起伏應保留：原 ${s0.p90p10.toFixed(3)} → 修後 ${s1.p90p10.toFixed(3)} st`);

  // 2. 滑音：67 → 69 (+2 st 緩滑)，整顆升 +1.5 st
  const glide = synthTone([{start: 0.2, end: 1.2, midi: 67, endMidi: 69}], R, 1.4);
  const anG = analyzeSource([glide], R);
  const tuneG = {notes: anG.notes.map(n => ({...n, shift: 1.5}))};
  const [outG] = renderClipTune([glide], tuneG, R);
  const mEarly = medianMidiIn(outG, Math.round(0.28 * R), Math.round(0.45 * R));
  const mLate = medianMidiIn(outG, Math.round(0.95 * R), Math.round(1.12 * R));
  assert.ok(mLate - mEarly > 1.0, `滑音上行趨勢應保留：前 ${mEarly.toFixed(2)} → 後 ${mLate.toFixed(2)}`);

  // 3. 子音＋母音：移動母音音高，前面的 /s/ 子音應逐樣本不動
  const cv = synthConsonantVowel(R);
  const anCV = analyzeSource([cv], R);
  assert.ok(anCV.notes.length >= 1);
  const tuneCV = {notes: anCV.notes.map(n => ({...n, shift: 3}))};
  const [outCV] = renderClipTune([cv], tuneCV, R);
  const consEnd = Math.min(Math.round(0.31 * R), anCV.notes[0].srcStart);
  assert.equal(same(outCV.subarray(Math.round(0.20 * R), consEnd), cv.subarray(Math.round(0.20 * R), consEnd)), '', '音符前子音必須原封不動');
});

test('水平時間位移、長度伸縮、切音與合併：起音與時長精準、無爆音與斷裂', () => {
  const x = synthTone([{start: 0.40, end: 1.00, midi: 69}], R, 2.0);
  const an = analyzeSource([x], R);
  assert.equal(an.notes.length, 1);
  const n0 = an.notes[0];

  // 1. 往右平移 +150 ms（+7200 樣本），不改長短與音高
  const shiftFrames = Math.round(0.15 * R);
  const moved = {notes: [{...n0, start: n0.srcStart + shiftFrames, end: n0.srcEnd + shiftFrames}]};
  const [yMove] = renderClipTune([x], moved, R);
  const o0 = onsetFrame(x, 0, x.length), o1 = onsetFrame(yMove, 0, yMove.length);
  assert.ok(Math.abs((o1 - o0) - shiftFrames) <= 120, `起音位移應為 ${shiftFrames}，實測 ${o1 - o0}`);
  // 平移後音符本體逐樣本相同，音高不變
  assert.equal(same(yMove.subarray(moved.notes[0].start, moved.notes[0].end), x.subarray(n0.srcStart, n0.srcEnd)), '', '單純平移音符本體逐樣本相同');

  // 2. 拉長 1.35 倍（不改音高）
  const extra = Math.round((n0.srcEnd - n0.srcStart) * 0.35);
  const stretched = {notes: [{...n0, end: n0.srcEnd + extra}]};
  const [yStr] = renderClipTune([x], stretched, R);
  const mStr = medianMidiIn(yStr, n0.start + 3000, stretched.notes[0].end - 3000);
  assert.ok(Math.abs(mStr - 69) < 0.15, `拉長不該走音：實測 ${mStr.toFixed(3)}`);
  // 新延伸尾段確實有能量（不是補靜音）
  assert.ok(rmsWindow(yStr, n0.srcEnd + 1000, stretched.notes[0].end - 2000) > 0.08, '拉長尾段應有連續歌聲');
  // 邊界無尖峰爆音
  let maxJump = 0;
  for (let i = 1; i < yStr.length; ++i) maxJump = Math.max(maxJump, Math.abs(yStr[i] - yStr[i - 1]));
  assert.ok(maxJump < 0.35, `不應出現接縫爆音（最大單樣本跳幅 ${maxJump.toFixed(4)}）`);

  // 3. 切音後各自獨立移調，再合併還原
  const p = emptyProject('split-merge');
  const vid = p.tracks[1].id;
  E.addSource(p, 'v', {frames: x.length, channels: 1, name: 'v'});
  const c = E.addClip(p, vid, 'v', 0);
  const mid = Math.round((n0.srcStart + n0.srcEnd) / 2);
  const right = E.tuneSplitNote(p, c.id, n0.id, mid, an.notes, an.track);
  assert.ok(right && c.tune.notes.length === 2, '切開後應為 2 顆音');
  E.tuneSetPitch(p, c.id, c.tune.notes[0].id, -2);
  E.tuneSetPitch(p, c.id, c.tune.notes[1].id, +3);
  check(p);
  const [ySplit] = renderClipTune([x], c.tune, R);
  const mL = medianMidiIn(ySplit, c.tune.notes[0].start + 2000, c.tune.notes[0].end - 2000);
  const mR = medianMidiIn(ySplit, c.tune.notes[1].start + 2000, c.tune.notes[1].end - 2000);
  assert.ok(Math.abs(mL - 67) < 0.15, `前半降 -2 st 應近 67，實測 ${mL.toFixed(3)}`);
  assert.ok(Math.abs(mR - 72) < 0.15, `後半升 +3 st 應近 72，實測 ${mR.toFixed(3)}`);

  const merged = E.tuneMergeNotes(p, c.id, c.tune.notes[0].id, c.tune.notes[1].id, null, an.track);
  assert.ok(merged && c.tune.notes.length === 1, '合併後應回 1 顆音');
  check(p);
});

test('專案整合：非破壞式保留（移動／修剪／重開草稿）、復原回原音、未編輯軌不動、預覽與匯出逐樣本一致', async () => {
  const bk = [synthTone([{start: 0.1, end: 2.2, midi: 57}], R, 2.5), synthTone([{start: 0.1, end: 2.2, midi: 60}], R, 2.5)];
  const v1 = [synthTone([{start: 0.3, end: 1.1, midi: 69}, {start: 1.3, end: 2.0, midi: 71}], R, 2.4)];
  const v2 = [synthTone([{start: 0.4, end: 1.6, midi: 64}], R, 2.0)];

  const p0 = emptyProject('parity');
  const t1 = p0.tracks[1].id, t2 = E.addVocal(p0).id;
  E.addSource(p0, 'bk', {frames: bk[0].length, channels: 2, name: 'bk'});
  E.addSource(p0, 'v1', {frames: v1[0].length, channels: 1, name: 'v1'});
  E.addSource(p0, 'v2', {frames: v2[0].length, channels: 1, name: 'v2'});
  E.addClip(p0, 'backing', 'bk', 0);
  const c1 = E.addClip(p0, t1, 'v1', 12000);
  E.addClip(p0, t2, 'v2', 24000);

  // 舊專案無 tune 欄位：相容驗證通過
  const legacyJson = JSON.stringify(p0);
  assert.ok(migrate(legacyJson));

  const doc = new Doc(p0);
  const eng = new Engine({rate: R, renderer: nodeRenderer(), sink: sink()});
  eng.addSource('bk', bk); eng.addSource('v1', v1); eng.addSource('v2', v2);
  await eng.sync(doc.project);
  const origV1 = eng.result(t1).audio[0].slice();
  const origV2 = eng.result(t2).audio[0].slice();
  const origBk = eng.result('backing').audio[0].slice();

  // 手動修音 v1 第一顆音 +2 st、第二顆音往右移 40 ms
  const an = analyzeSource(v1, R);
  doc.change('tune-pitch', q => E.tuneSetPitch(q, c1.id, an.notes[0].id, 2, an.notes));
  doc.change('tune-move', q => E.tuneMoveNote(q, c1.id, an.notes[1].id, an.notes[1].srcStart + Math.round(0.04 * R), an.notes));
  await eng.sync(doc.project);

  // 未編輯軌（backing 與 v2）必須逐樣本完全未變
  assert.equal(same(eng.result('backing').audio[0], origBk), '', '伴奏軌不可被動到');
  assert.equal(same(eng.result(t2).audio[0], origV2), '', '未編輯人聲軌不可被動到');
  // 已編輯軌確實改變
  assert.notEqual(same(eng.result(t1).audio[0], origV1), '', '已編輯人聲軌應反映手動修音');

  // 移動＋修剪片段後，手動修音必須保留且仍正常渲染
  doc.change('move-clip', q => E.moveClip(q, c1.id, 24000));
  doc.change('trim-clip', q => E.trimClip(q, c1.id, 'start', 24000 + Math.round(0.15 * R)));
  const movedClip = track(doc.project, t1).clips[0];
  assert.ok(hasActiveTune(movedClip.tune), '移動與修剪後手動修音不可遺失');
  await eng.sync(doc.project);
  const exAfterTrim = await eng.exportMix(doc.project);
  assert.ok(exAfterTrim.frames > 0);

  // 存進草稿並以新 DraftStore 讀回（模擬重新整理）
  const kv = new MemoryKV();
  await new DraftStore(kv).save(doc.project, id => eng.sources.get(id));
  const reopened = await new DraftStore(kv).load();
  assert.equal(JSON.stringify(reopened.project), JSON.stringify(doc.project), '草稿重開專案完全一致');

  // 用重開的專案新建引擎匯出，必須與原引擎匯出逐樣本一致（預覽／重開／匯出同路徑）
  const eng2 = new Engine({rate: R, renderer: nodeRenderer(), sink: sink()});
  for (const [id, a] of reopened.audio) eng2.addSource(id, a);
  const exReopened = await eng2.exportMix(reopened.project);
  assert.equal(same(exReopened.L, exAfterTrim.L), '', '重開後匯出左聲道逐樣本一致');
  assert.equal(same(exReopened.R, exAfterTrim.R), '', '重開後匯出右聲道逐樣本一致');

  // 連按 4 次復原（回到修音前）→ 聲音必須逐樣本回到最初原音
  for (let k = 0; k < 4; ++k) assert.equal(doc.undo(), true);
  assert.equal(hasActiveTune(track(doc.project, t1).clips[0].tune), false);
  await eng.sync(doc.project);
  assert.equal(same(eng.result(t1).audio[0], origV1), '', '復原後必須逐樣本回到原音');

  // 壞的修音資料必須被 check() 擋下
  const bad = structuredClone(p0);
  track(bad, t1).clips[0].tune = {notes: [{id: 'n1', srcStart: 500, srcEnd: 400, start: 500, end: 600, origPitch: 69, shift: 0}]};
  assert.throws(() => check(bad), /專案檔損壞/);
});

test('真實授權本機人聲（VocalSet CC BY 4.0）實測：偵測、手動升降調與時間伸縮無 NaN／無爆音', () => {
  const wavPath = process.env.VOCALSET_WAV ? resolve(process.env.VOCALSET_WAV) : null;
  if (!wavPath) return;
  let raw;
  try { raw = readFileSync(wavPath); } catch { return; }
  // 簡易讀取 16-bit 或 24-bit WAV 並轉 48 kHz（若原取樣率不同則線性重採樣）
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  let off = 12, sr = 44100, bits = 16, ch = 1, dataOff = 0, dataLen = 0;
  while (off + 8 <= raw.byteLength) {
    const id = String.fromCharCode(raw[off], raw[off + 1], raw[off + 2], raw[off + 3]);
    const sz = dv.getUint32(off + 4, true);
    if (id === 'fmt ') { ch = dv.getUint16(off + 10, true); sr = dv.getUint32(off + 12, true); bits = dv.getUint16(off + 22, true); }
    else if (id === 'data') { dataOff = off + 8; dataLen = sz; break; }
    off += 8 + sz + (sz & 1);
  }
  assert.ok(dataLen > 0, '讀取真實授權示範人聲');
  const bps = bits >> 3, frames = Math.min(Math.floor(dataLen / (bps * ch)), sr * 6);
  const src = new Float32Array(frames);
  for (let i = 0; i < frames; ++i) {
    const p = dataOff + i * bps * ch;
    src[i] = bits === 16 ? dv.getInt16(p, true) / 32768 : ((raw[p] | (raw[p + 1] << 8) | (raw[p + 2] << 16)) << 8 >> 8) / 8388608;
  }
  const n48 = Math.round(frames * R / sr);
  const mono = new Float32Array(n48);
  for (let i = 0; i < n48; ++i) {
    const u = i * (sr / R), j = Math.floor(u), f = u - j;
    mono[i] = src[j] + ((src[Math.min(frames - 1, j + 1)] - src[j]) * f);
  }

  const an = analyzeSource([mono], R);
  assert.ok(an.notes.length >= 3, `真實人聲應切出多顆音符，實際 ${an.notes.length}`);
  // 選最長的一顆音符升 +2 st
  const longest = [...an.notes].sort((a, b) => (b.srcEnd - b.srcStart) - (a.srcEnd - a.srcStart))[0];
  const tune = {notes: an.notes.map(n => n.id === longest.id ? {...n, shift: 2} : {...n})};
  const [out] = renderClipTune([mono], tune, R);
  let peak = 0, badNum = 0;
  for (let i = 0; i < out.length; ++i) {
    if (!Number.isFinite(out[i])) ++badNum;
    const a = Math.abs(out[i]); if (a > peak) peak = a;
  }
  assert.equal(badNum, 0, '真實人聲渲染不可有 NaN/Infinity');
  assert.ok(peak > 0.05 && peak <= 1.2, `真實人聲峰值合理：${peak.toFixed(3)}`);
  const pad = Math.min(2400, Math.floor((longest.srcEnd - longest.srcStart) * 0.15));
  const m0 = medianMidiIn(mono, longest.srcStart + pad, longest.srcEnd - pad);
  const m1 = medianMidiIn(out, longest.start + pad, longest.end - pad);
  assert.ok(Math.abs((m1 - m0) - 2) < 0.35, `真實人聲升 +2 st 實測偏移 ${(m1 - m0).toFixed(3)} st（原 ${m0.toFixed(2)} → 修後 ${m1.toFixed(2)}）`);
});
