// SPDX-License-Identifier: AGPL-3.0-only
// 改參數快速聽到：存檔點（前面沒改的工具不重算）與播放頭附近先預覽。最後結果一定和從頭整段算逐樣本相同。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {voice} from '../../web/signal.mjs';
import {defaults} from '../../web/app/tools.mjs';
import {modules, nodeRenderer, sink, same} from './helpers.mjs';
import {renderChain, TrackRenderer} from '../src/core/render.mjs';
import {Engine, activeSlots} from '../src/core/engine.mjs';
import {emptyProject, presetChain, track} from '../src/core/project.mjs';
import {addSource, addClip} from '../src/core/edit.mjs';
import {assemble} from '../src/core/timeline.mjs';

const R = 48000;
const chain = () => ['click', 'room', 'magnet', 'ride', 'eq', 'ess', 'glue', 'space', 'push'].map(id => ({id, set: defaults(id)}));
const fresh = async (x, slots) => (await renderChain({modules, rate: R, audio: x.map(v => v.slice()), slots})).audio;
const eq = (a, b, what) => { assert.equal(a.length, b.length, what); for (let c = 0; c < a.length; ++c) assert.equal(same(a[c], b[c]), '', what); };

test('存檔點：改後面的工具只重算後面，結果和從頭算逐樣本相同（同一款連改、改更後面、改更前面）', async () => {
  const x = voice(R, 1, 8), tr = new TrackRenderer(modules), input = 'dry-1';
  let slots = chain(), serial = 0;
  const run = async keepAt => tr.render({serial: ++serial, rate: R, audio: x.map(v => v.slice()), slots, input, keepAt});
  let r = await run(-1);
  eq(r.audio, await fresh(x, slots), '第一次');
  // 改第 7 款（glue）：第一次從頭算，順便存 glue 之前
  slots = slots.map((s, i) => i === 6 ? {...s, set: {...s.set, amount: 80}} : s);
  r = await run(6);
  assert.equal(r.start, 0); assert.equal(r.kept, 6);
  eq(r.audio, await fresh(x, slots), '存檔那輪');
  // 再改 glue：從存檔點接著算
  slots = slots.map((s, i) => i === 6 ? {...s, set: {...s.set, amount: 20, ratio: 5}} : s);
  r = await run(6);
  assert.equal(r.start, 6, '前 6 款沒重算');
  eq(r.audio, await fresh(x, slots), '接著算');
  for (const id of ['click', 'room', 'magnet']) assert.ok(r.meters[id].data.some(v => v > -100), `${id} 錶頭沿用存檔點的`);
  // 改更後面的 push：存檔點仍可用（從 glue 開始算），改存 push 之前
  slots = slots.map((s, i) => i === 8 ? {...s, set: {...s.set, drive: 6}} : s);
  r = await run(8);
  assert.equal(r.start, 6); assert.equal(r.kept, 8);
  eq(r.audio, await fresh(x, slots), '改更後面');
  // 改更前面的 ride：不能用，從頭算
  slots = slots.map((s, i) => i === 3 ? {...s, set: {...s.set, range: 12}} : s);
  r = await run(3);
  assert.equal(r.start, 0);
  eq(r.audio, await fresh(x, slots), '改更前面');
  // 乾聲換了（片段移動）：不能用
  const y = voice(R, 1, 8).map(v => v.map(s => s * .5));
  r = await tr.render({serial: ++serial, rate: R, audio: y.map(v => v.slice()), slots, input: 'dry-2', keepAt: 3});
  assert.equal(r.start, 0);
  eq(r.audio, await fresh(y, slots), '乾聲換了');
});

// 預覽與正式結果有多像：波形（dB，越大越像）與 20 ms 音量包絡（dB 誤差）。
function likeness(patch, want) {
  let err = 0, sig = 0, env = 0, n = 0;
  const p = patch.data[0], w = want[0].subarray(patch.at, patch.at + p.length), hop = 960;
  for (let i = 0; i < p.length; ++i) { const d = p[i] - w[i]; err += d * d; sig += w[i] * w[i]; }
  for (let i = 0; i + hop <= p.length; i += hop) {
    let a = 0, b = 0;
    for (let j = i; j < i + hop; ++j) { a += p[j] * p[j]; b += w[j] * w[j]; }
    if (b > 1e-6 * hop) { env += Math.abs(10 * Math.log10((a + 1e-12) / (b + 1e-12))); ++n; }
  }
  return {snr: 10 * Math.log10(sig / Math.max(err, 1e-30)), envDb: env / n};
}

test('預覽：先送出播放頭附近一段（比整段快很多），整段算完逐樣本等於從頭算；第二次改同一款，預覽幾乎就是正式結果', async () => {
  const x = voice(R, 1, 40), tr = new TrackRenderer(modules);
  let slots = chain(), serial = 0;
  await tr.render({serial: ++serial, rate: R, audio: x.map(v => v.slice()), slots, input: 'd', keepAt: -1});
  for (const [round, amount] of [[1, 85], [2, 25]]) {
    slots = slots.map((s, i) => i === 6 ? {...s, set: {...s.set, amount}} : s);
    let patch = null, patchAt = 0;
    const t0 = performance.now();
    const r = await tr.render({serial: ++serial, rate: R, audio: x.map(v => v.slice()), slots, input: 'd', keepAt: 6, preview: {t0: 20 * R, t1: 26 * R},
      onPreview: p => { patch = p; patchAt = performance.now() - t0; }});
    const total = performance.now() - t0, want = await fresh(x, slots);
    eq(r.audio, want, `第 ${round} 次正式結果`);
    assert.ok(patch && patch.at === 20 * R && patch.data[0].length === 6 * R);
    assert.ok(patchAt < total / 3, `預覽 ${patchAt.toFixed(0)} ms，整段 ${total.toFixed(0)} ms`);
    const k = likeness(patch, want);
    console.log(`  第 ${round} 次：預覽 ${patchAt.toFixed(0)} ms／整段 ${total.toFixed(0)} ms，波形相似 ${k.snr.toFixed(1)} dB，音量包絡平均差 ${k.envDb.toFixed(2)} dB`);
    // 第 1 次預覽要從頭算九款（含 Pitch Magnet：它重新合成的相位跟整首的歷史有關，波形不會一樣，但音量與音高一樣）。
    if (round === 1) assert.ok(k.envDb < 1, `音量包絡差 ${k.envDb} dB`);
    // 第 2 次從存檔點（glue 之前）開始，後面三款的狀態很快就收斂，預覽幾乎就是正式結果。
    else assert.ok(k.snr > 60, `波形相似只有 ${k.snr} dB`);
  }
});

function song() {
  const p = emptyProject('t'), v = p.tracks[1], audio = {bk: voice(R, 2, 20).map(x => x.map(s => s * .4)), v1: voice(R, 1, 18)};
  for (const [id, a] of Object.entries(audio)) addSource(p, id, {frames: a[0].length, channels: a.length});
  addClip(p, 'backing', 'bk', 0); addClip(p, v.id, 'v1', 12000);
  v.chain = presetChain('auto');
  return {p, v, audio};
}

test('引擎：正在編輯的軌改參數，先收到標示為預覽的片段，最後換成正式結果；匯出只用正式結果', async () => {
  const {p, v, audio} = song(), states = [];
  const e = new Engine({rate: R, renderer: nodeRenderer(), sink: sink(), onState: (id, st) => states.push({id, ...st})});
  for (const [id, a] of Object.entries(audio)) e.addSource(id, a);
  await e.sync(p);
  e.setFocus({track: v.id, from: 4 * R, to: 10 * R});
  const q = structuredClone(p); track(q, v.id).chain.find(s => s.id === 'glue').values.amount = 90;
  const n0 = e.sink.received.length;
  await e.sync(q);
  const got = e.sink.received.slice(n0).filter(r => r.id === v.id);
  assert.ok(got[0].patch && !got[0].data, '先來的是預覽');
  assert.ok(got[1].data && !got[1].patch, '再來是正式結果');
  assert.ok(states.some(s => s.id === v.id && s.busy && s.preview), '狀態有標示預覽');
  assert.equal(e.sink.tracks.get(v.id).patch, null, '正式結果到了，預覽作廢');
  const t = track(q, v.id), want = await renderChain({modules, rate: R, audio: assemble(t.clips, audio, q.sources, got[1].data[0].length, 1, R), slots: activeSlots(t)});
  eq(got[1].data, want.audio, '正式結果逐樣本相同');
  // 再改一次同一款：從存檔點開始
  const q2 = structuredClone(q); track(q2, v.id).chain.find(s => s.id === 'glue').values.amount = 30;
  await e.sync(q2);
  const log = e.renderer.log.filter(l => l.track === v.id).at(-1);
  assert.ok(log.start > 0, `從第 ${log.start} 款開始算`);
  const t2 = track(q2, v.id), want2 = await renderChain({modules, rate: R, audio: assemble(t2.clips, audio, q2.sources, want.audio[0].length, 1, R), slots: activeSlots(t2)});
  eq(e.result(v.id).audio, want2.audio, '第二次也逐樣本相同');
  const ex = await e.exportMix(q2);
  assert.ok(ex.frames > 0);
});

test('引擎：同時最多算 parallel 軌，正在編輯的軌插隊', async () => {
  const {p, audio} = song();
  const r = nodeRenderer();
  const e = new Engine({rate: R, renderer: r, sink: sink(), parallel: 1});
  for (const [id, a] of Object.entries(audio)) e.addSource(id, a);
  const q = structuredClone(p);
  for (let k = 0; k < 3; ++k) { const t = {...structuredClone(q.tracks[1]), id: 'x' + k}; q.tracks.push(t); }
  q.tracks[0].chain = presetChain('auto');
  e.setFocus({track: 'x2', from: 0, to: R});
  await e.sync(q);
  assert.equal(r.maxRunning, 1);
  const order = r.log.map(l => l.track);
  assert.ok(order.indexOf('x2') <= 1, `x2 排在第 ${order.indexOf('x2')} 個`);
});

test('一段一段寫的 WAV 和整首寫的一模一樣；沒開工具的整段伴奏直接用音檔、不複製', async () => {
  const {wav24, wav24Writer} = await import('../src/core/wav.mjs');
  const {p, v, audio} = song();
  const e = new Engine({rate: R, renderer: nodeRenderer(), sink: sink()});
  for (const [id, a] of Object.entries(audio)) e.addSource(id, a);
  await e.sync(p);
  assert.equal(e.result('backing').audio[0], audio.bk[0], '伴奏沒有被複製');
  const whole = await e.exportMix(p), w = wav24Writer(whole.frames, 2, R);
  const r = await e.exportMix(p, {chunk: 10000, onChunk: (l, rr, at) => w.write([l, rr], at)});
  assert.equal(r.L, null);
  const a = wav24([whole.L, whole.R], R).bytes;
  assert.equal(Buffer.compare(Buffer.from(a), Buffer.from(w.bytes)), 0);
  void v;
});
