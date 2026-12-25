// SPDX-License-Identifier: AGPL-3.0-only
// 第 1 階段：音訊引擎。在 studio/ 執行：node --test web-studio/tests/engine.test.mjs（全程不出聲，不用麥克風）
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {voice} from '../../web/signal.mjs';
import {Chain, Loudness, CHUNK, inputGain} from '../../web/app/engine.mjs';
import {tidy} from '../../web/app/tidy.mjs';
import {ORDER, defaults} from '../../web/app/tools.mjs';
import {modules, nodeRenderer, sink, same} from './helpers.mjs';
import {renderChain} from '../src/core/render.mjs';
import {assemble, fadeFrames} from '../src/core/timeline.mjs';
import {Mixer, gains} from '../src/core/mix.mjs';
import {Engine, activeSlots} from '../src/core/engine.mjs';
import {emptyProject, presetChain, slot, track} from '../src/core/project.mjs';
import {addSource, addClip, addVocal, deleteClip, setTrack, setParam} from '../src/core/edit.mjs';
import {Doc} from '../src/core/doc.mjs';
import {probe, detect, placeTake} from '../src/core/latency.mjs';

const RATE = 48000;

test('片段逐樣本擺在正確位置，剪過的邊才有 2 ms 淡入淡出，重疊時後面的蓋前面', () => {
  const n = 20000, src = Float32Array.from({length: n}, (_, i) => (i + 1) / 1e5), meta = {a: {frames: n, channels: 1}, b: {frames: 100, channels: 1}};
  const other = Float32Array.from({length: 100}, (_, i) => -(i + 1) / 1e5);
  const fade = fadeFrames(RATE);
  // 1. 沒剪過的整段：一個樣本都不差，前後都是 0
  let [y] = assemble([{source: 'a', at: 1001, offset: 0, length: n}], {a: [src]}, meta, 30000, 1, RATE);
  assert.equal(y[1000], 0); assert.equal(y[1001 + n], 0);
  for (let i = 0; i < n; ++i) assert.equal(y[1001 + i], src[i]);
  // 2. 剪過的片段：從音檔第 333 個樣本開始、長 4000，頭尾各 96 個樣本淡入淡出，中間逐樣本相同
  [y] = assemble([{source: 'a', at: 7, offset: 333, length: 4000}], {a: [src]}, meta, 5000, 1, RATE);
  assert.equal(fade, 96);
  for (let k = 0; k < 4000; ++k) {
    const want = k < fade ? Math.fround(src[333 + k] * ((k + .5) / fade)) : k >= 4000 - fade ? Math.fround(src[333 + k] * ((4000 - k - .5) / fade)) : src[333 + k];
    assert.equal(y[7 + k], want, `第 ${k} 個樣本`);
  }
  assert.equal(y[6], 0); assert.equal(y[4007], 0);
  // 3. 重疊：後面那段蓋過前面
  [y] = assemble([{source: 'a', at: 0, offset: 0, length: n}, {source: 'b', at: 500, offset: 0, length: 100}], {a: [src], b: [other]}, meta, n, 1, RATE);
  assert.equal(y[499], src[499]); assert.equal(y[500], other[0]); assert.equal(y[599], other[99]); assert.equal(y[600], src[600]);
  // 4. 單聲道放進立體聲軌：兩邊一樣
  const [l, r] = assemble([{source: 'a', at: 3, offset: 0, length: n}], {a: [src]}, meta, n + 3, 2, RATE);
  assert.equal(same(l, r), '');
});

// 和 /try/ 背景執行緒同樣的做法（engine.mjs 的 Chain，已和原生版逐樣本比過），再除回增益。
async function reference(x, slots) {
  const rate = RATE, ref = x.map(v => v.slice());
  for (const v of ref) tidy(v);
  const m = new Loudness(rate, ref.length);
  for (let i = 0; i < ref[0].length; i += CHUNK) m.add(ref.map(v => v.subarray(i, i + CHUNK)));
  const gain = inputGain(m.value), chain = await Chain.open(modules, rate, ref.length, slots);
  const total = ref[0].length + chain.latency, work = ref.map(v => { const y = new Float32Array(total); y.set(v); tidy(y, gain); return y; });
  for (let i = 0; i < total; i += CHUNK) chain.run(work.map(y => y.subarray(i, Math.min(total, i + CHUNK))));
  const lat = chain.latency;
  chain.close();
  return work.map(y => { const z = y.slice(lat); for (let i = 0; i < z.length; ++i) z[i] *= 1 / gain; return z; });
}

test('每軌套鏈的結果和現有引擎逐樣本相同（不放寬標準），錶頭有讀到真的數字', async () => {
  const custom = ['push', 'space', 'magnet', 'eq', 'click', 'glue', 'room', 'ess', 'ride'].map(id => ({id, set: defaults(id)}));
  for (const [label, channels, slots] of [['auto 單聲道', 1, activeSlots({chain: presetChain('auto')})], ['九款亂序 立體聲', 2, custom], ['pitchy 單聲道', 1, activeSlots({chain: presetChain('pitchy')})]]) {
    const x = voice(RATE, channels, 6), want = await reference(x, slots);
    const got = await renderChain({modules, rate: RATE, audio: x.map(v => v.slice()), slots});
    for (let c = 0; c < channels; ++c) assert.equal(same(got.audio[c], want[c]), '', label);
    for (const s of slots) {
      const m = got.meters[s.id];
      assert.ok(m && m.data.every(Number.isFinite), `${label} ${s.id} 錶頭`);
      assert.ok(m.data.some(v => v !== m.data[0]), `${label} ${s.id} 錶頭沒在動`);
    }
  }
});

// 假的 AudioWorklet 環境：真的載入 mixer.worklet.mjs，一次餵 128 個樣本。
async function worklet() {
  let Processor;
  globalThis.sampleRate = RATE; globalThis.currentFrame = 0;
  globalThis.AudioWorkletProcessor = class { constructor() { this.port = {posted: [], postMessage(m) { this.posted.push(m); }}; } };
  globalThis.registerProcessor = (name, cls) => { Processor = cls; };
  await import(`../src/audio/mixer.worklet.mjs?${Math.random()}`);
  const p = new Processor();
  return {p, send: m => p.port.onmessage({data: m})};
}
async function stream(engine, project, frames) {
  const {p, send} = await worklet();
  for (const t of project.tracks) { const r = engine.result(t.id); if (r) send({type: 'audio', id: t.id, data: r.audio}); }
  send({type: 'params', tracks: project.tracks, limiter: project.limiter, metro: {on: false}});
  globalThis.currentFrame = 4096 * 7; // 聲卡時鐘不是從 0 開始
  send({type: 'play', start: 0});
  const L = new Float32Array(frames), R = new Float32Array(frames);
  for (let i = 0; i < frames; i += 128) {
    const l = new Float32Array(128), r = new Float32Array(128);
    p.process([[]], [[l, r]]);
    L.set(l.subarray(0, Math.min(128, frames - i)), i); R.set(r.subarray(0, Math.min(128, frames - i)), i);
    globalThis.currentFrame += 128;
  }
  return {L, R, posted: p.port.posted};
}

function song() {
  const p = emptyProject('test'), vocals = [p.tracks[1], addVocal(p), addVocal(p)], sources = {};
  const put = (id, audio) => { sources[id] = audio; addSource(p, id, {frames: audio[0].length, channels: audio.length, name: id}); };
  put('bk', voice(RATE, 2, 5).map(v => v.map(s => s * .5)));
  put('v1', voice(RATE, 1, 3)); put('v2', voice(RATE, 1, 2)); put('v3', voice(RATE, 1, 2));
  addClip(p, 'backing', 'bk', 0);
  addClip(p, vocals[0].id, 'v1', 24000 + 37);
  addClip(p, vocals[1].id, 'v2', 96001);
  addClip(p, vocals[2].id, 'v3', 50000);
  vocals[0].chain = presetChain('auto');
  vocals[1].chain = presetChain('dry'); // 有 Space Inflater，變成立體聲
  Object.assign(vocals[1], {vol: -3, pan: -.4});
  Object.assign(vocals[2], {vol: 2, pan: .7, mute: true});
  Object.assign(p.tracks[0], {vol: -2, pan: .2});
  return {p, sources, vocals};
}
function engineFor(sources, log) {
  const e = new Engine({rate: RATE, renderer: nodeRenderer(log), sink: sink()});
  for (const [id, a] of Object.entries(sources)) e.addSource(id, a);
  return e;
}

test('播放（AudioWorklet 每次 128 樣本）和匯出逐樣本相同；靜音、獨奏、限幅都一樣', async () => {
  const {p, sources, vocals} = song(), e = engineFor(sources);
  await e.sync(p);
  const ex = await e.exportMix(p);
  assert.equal(e.result(vocals[1].id).audio.length, 2, '有殘響的人聲軌是立體聲');
  const pb = await stream(e, p, ex.frames);
  assert.equal(same(pb.L, ex.L), ''); assert.equal(same(pb.R, ex.R), '');
  assert.equal(ex.limiter.acted, 0, '正常音量時限幅器不能動');
  // 靜音的軌等於不存在
  const q = structuredClone(p); q.tracks = q.tracks.filter(t => t.id !== vocals[2].id);
  const ex2 = await e.exportMix(q);
  assert.equal(same(ex2.L, ex.L), ''); assert.equal(same(ex2.R, ex.R), '');
  // 獨奏
  vocals[0].solo = true;
  const s1 = await e.exportMix(p), s2 = await stream(e, p, s1.frames);
  assert.equal(same(s2.L, s1.L), '');
  const only = e.result(vocals[0].id).audio[0], [gL] = gains(vocals[0].vol, vocals[0].pan, 1);
  for (let i = 0; i < only.length; i += 997) assert.equal(s1.L[i], Math.fround(only[i] * gL), '獨奏時只剩這一軌');
  vocals[0].solo = false;
  // 推太大聲：限幅器要動、要回報，播放與匯出仍然相同，而且不超過 -0.3 dBFS
  for (const t of p.tracks) t.vol = 12;
  const loud = await e.exportMix(p), lp = await stream(e, p, loud.frames);
  assert.ok(loud.limiter.acted > 0 && loud.limiter.maxReductionDb < 0);
  assert.equal(same(lp.L, loud.L), ''); assert.equal(same(lp.R, loud.R), '');
  let top = 0;
  for (let i = 0; i < loud.frames; ++i) top = Math.max(top, Math.abs(loud.L[i]), Math.abs(loud.R[i]));
  assert.ok(top <= Math.fround(10 ** (-.3 / 20)) + 1e-7, `最大 ${top}`);
  assert.ok(lp.posted.some(m => m.type === 'meter' && m.acted > 0), '播放時也回報限幅');
});

test('延遲量測：合成的回送訊號（衰減、雜訊、直流、喇叭低通）量得準，錄音擺回時間軸逐樣本對齊', () => {
  const play = probe(RATE);
  for (const D of [0, 1, 913, 2371, 14400]) {
    let s = 99;
    const noise = () => { s = (s * 16807) % 2147483647; return s / 2147483647 - .5; };
    const heard = new Float32Array(play.length + D + 4800);
    for (let i = 0; i < play.length; ++i) heard[i + D] = .3 * play[i];
    for (let i = 0; i < heard.length; ++i) heard[i] += .002 * noise() + .01;
    const r = detect(play, heard, RATE);
    assert.equal(r.frames, D); assert.ok(r.confidence > 3, `把握度 ${r.confidence}`);
    const soft = heard.map((v, i) => .5 * v + .5 * (heard[i - 1] ?? 0));
    assert.ok(Math.abs(detect(play, soft, RATE).frames - D) <= 1, '喇叭低通後差不到 1 個樣本');
  }
  // 完整流程：預備拍一小節後從時間軸 2 秒開始錄，歌手照伴奏唱（這裡直接用伴奏當歌聲），喇叭到麥克風 2371 個樣本。
  const D = 2371, backing = voice(RATE, 1, 8)[0], bpm = 120, countIn = 4 * RATE * 60 / bpm, from = 2 * RATE, start = from - countIn;
  const ctx0 = 123456, first = ctx0 + 384, frames = 4 * RATE;
  const mic = Float32Array.from({length: frames}, (_, k) => backing[start + (first + k - ctx0) - D] ?? 0);
  const take = placeTake({start, ctx0, first, latency: D, from, frames});
  assert.equal(take.at, from);
  for (let j = 0; j < take.length; ++j) if (mic[take.offset + j] !== backing[take.at + j]) assert.fail(`第 ${j} 個樣本沒對齊`);
  const off = placeTake({start, ctx0, first, latency: D - 1, from, frames});
  assert.notEqual(mic[off.offset + 1000], backing[off.at + 1000], '差 1 個樣本測試要抓得到');
});

test('同一軌改設定：舊的那輪中途作廢，舊結果不會送進混音器', async () => {
  const {p, sources, vocals} = song(), log = [], e = engineFor(sources, log);
  await e.sync(p);
  const id = vocals[0].id, before = e.sink.received.length;
  const p1 = structuredClone(p); track(p1, id).chain.find(s => s.id === 'glue').values.amount = 80;
  const p2 = structuredClone(p); track(p2, id).chain.find(s => s.id === 'glue').values.amount = 20;
  const first = e.sync(p1);
  await new Promise(r => setTimeout(r, 5)); // 第一輪已經開始算
  const second = e.sync(p2);
  await Promise.all([first, second]);
  const mine = log.filter(l => l.track === id).slice(-2);
  assert.deepEqual(mine.map(l => l.outcome), ['cancelled', 'done']);
  const got = e.sink.received.slice(before).filter(r => r.id === id);
  assert.equal(got.length, 1, '只送一次，而且是新的');
  const want = await renderChain({modules, rate: RATE, audio: assemble(track(p2, id).clips, sources, p2.sources, got[0].data[0].length, 1, RATE), slots: activeSlots(track(p2, id))});
  assert.equal(same(got[0].data[0], want.audio[0]), '');
  assert.equal(e.status(id).busy, false);
});

test('復原不會弄丟聲音：刪掉片段、清掉沒用的音檔、再復原，聲音逐樣本回來', async () => {
  const {p, sources, vocals} = song(), e = engineFor(sources), id = vocals[0].id;
  const doc = new Doc(p);
  await e.sync(doc.project);
  const original = e.result(id).audio[0].slice();
  const clip = track(doc.project, id).clips[0].id;
  doc.change('刪除', q => deleteClip(q, clip));
  doc.change('換情境', q => { track(q, id).chain = presetChain('thin'); });
  e.dropUnused(doc.referenced());
  assert.ok(e.sources.has('v1'), '復原還用得到，不能丟');
  await e.sync(doc.project);
  doc.undo(); doc.undo();
  e.cache.clear(); // 不靠快取，從音檔重剪一次
  await e.sync(doc.project);
  assert.equal(same(e.result(id).audio[0], original), '');
  doc.redo(); doc.redo();
  const small = new Doc(doc.project, {limit: 1});
  small.change('a', q => setTrack(q, id, {vol: -1}));
  small.change('b', q => setTrack(q, id, {vol: -2}));
  e.dropUnused(small.referenced());
  assert.ok(!e.sources.has('v1'), '真的沒人用了才丟');
});
