// SPDX-License-Identifier: AGPL-3.0-only
// 第 2 階段：剪輯模型、復原、草稿（重新載入、空間不足、寫到一半中斷、資料壞掉）。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {emptyProject, check, migrate, track, projectFrames, presetChain, FORMAT, VERSION} from '../src/core/project.mjs';
import * as E from '../src/core/edit.mjs';
import {Doc} from '../src/core/doc.mjs';
import {DraftStore, MemoryKV, checksum, KEY} from '../src/core/draft.mjs';
import {snap} from '../src/core/timeline.mjs';

const R = 48000;
function base() {
  const p = emptyProject('t'), v = p.tracks[1].id, audio = new Map();
  for (const [id, n, ch] of [['bk', R * 4, 2], ['a', R, 1], ['b', R / 2, 1]]) {
    audio.set(id, Array.from({length: ch}, (_, c) => Float32Array.from({length: n}, (_, i) => Math.sin(i / (7 + c)) * .3)));
    E.addSource(p, id, {frames: n, channels: ch, name: id});
  }
  E.addClip(p, 'backing', 'bk', 0);
  const c = E.addClip(p, v, 'a', R);
  return {p, v, c, audio};
}

test('剪開、修邊、移動、刪除、跨軌移動，數字都對，而且不碰音檔本身', () => {
  const {p, v, c} = base();
  const right = E.splitClip(p, c.id, R + 1000);
  const [l, r] = track(p, v).clips;
  assert.deepEqual([l.at, l.offset, l.length], [R, 0, 1000]);
  assert.deepEqual([r.at, r.offset, r.length, r.id], [R + 1000, 1000, R - 1000, right.id]);
  assert.equal(E.splitClip(p, c.id, R + 10), false, '太靠邊不剪');
  E.trimClip(p, r.id, 'start', R + 5000);
  assert.deepEqual([r.at, r.offset, r.length], [R + 5000, 5000, R - 5000]);
  E.trimClip(p, r.id, 'start', 0); // 拉回去最多到音檔開頭
  assert.deepEqual([r.at, r.offset, r.length], [R, 0, R]);
  E.trimClip(p, r.id, 'end', R * 10);
  assert.equal(r.length, R, '不能拉超過音檔');
  E.trimClip(p, r.id, 'end', R + 100);
  assert.equal(r.length, 100);
  E.moveClip(p, l.id, -500);
  assert.equal(l.at, 0, '不能放到 0 前面');
  const v2 = E.addVocal(p).id;
  E.moveClip(p, l.id, 777, v2);
  assert.equal(track(p, v2).clips[0].id, l.id); assert.equal(track(p, v).clips.length, 1);
  E.deleteClip(p, l.id);
  assert.equal(track(p, v2).clips.length, 0);
  check(p);
});

test('重錄蓋過舊的：被蓋住的部分剪掉，兩邊留下的接得剛好', () => {
  const {p, v, c} = base();
  E.addSource(p, 'take', {frames: 1000, channels: 1});
  const take = {id: 'take1', source: 'take', at: R + 2000, offset: 0, length: 1000};
  E.overwrite(p, v, take);
  const cl = track(p, v).clips.sort((a, b) => a.at - b.at);
  assert.deepEqual(cl.map(x => [x.at, x.offset, x.length]), [[R, 0, 2000], [R + 2000, 0, 1000], [R + 3000, 3000, R - 3000]]);
  check(p);
});

test('人聲軌最多 4 條；工具鏈開關、排序、移除、情境', () => {
  const p = emptyProject();
  for (let i = 0; i < 5; ++i) E.addVocal(p);
  assert.equal(p.tracks.filter(t => t.kind === 'vocal').length, 4);
  const v = p.tracks[1].id;
  E.applyPreset(p, v, 'auto');
  assert.deepEqual(track(p, v).chain.map(s => s.id), ['click', 'ride', 'eq', 'ess', 'glue', 'push']);
  assert.equal(track(p, v).open, 'eq');
  E.moveTool(p, v, 0, 5);
  assert.deepEqual(track(p, v).chain.map(s => s.id), ['ride', 'eq', 'ess', 'glue', 'push', 'click']);
  assert.equal(track(p, v).preset, null, '改過就不再是情境');
  E.toggleTool(p, v, 'eq'); assert.equal(track(p, v).chain[1].on, false);
  E.setParam(p, v, 'glue', 'amount', 80); assert.equal(track(p, v).chain[3].values.amount, 80);
  E.resetTool(p, v, 'glue'); assert.equal(track(p, v).chain[3].values.amount, 45);
  assert.equal(E.addTool(p, v, 'glue'), false, '同一款不能放兩次');
  E.addTool(p, v, 'space', 0); assert.equal(track(p, v).chain[0].id, 'space');
  E.removeTool(p, v, 'space'); assert.equal(track(p, v).chain.length, 6);
  check(p);
});

test('復原／重做：每步都回得去，拖拉合併成一步，檢查不過的動作整個不算數', () => {
  const {p, v, c} = base();
  const doc = new Doc(p), snaps = [JSON.stringify(doc.project)];
  doc.change('剪開', q => E.splitClip(q, c.id, R + 4000)); snaps.push(JSON.stringify(doc.project));
  for (let x = 0; x < 30; ++x) doc.change('移動', q => E.moveClip(q, c.id, R + x * 100), 'drag:' + c.id);
  snaps.push(JSON.stringify(doc.project));
  doc.change('情境', q => E.applyPreset(q, v, 'dry')); snaps.push(JSON.stringify(doc.project));
  assert.equal(doc.undoList.length, 3, '拖 30 下只算一步');
  assert.throws(() => doc.change('壞掉', q => { track(q, v).vol = NaN; }));
  assert.equal(JSON.stringify(doc.project), snaps[3], '失敗的動作沒有改到專案');
  for (let k = 2; k >= 0; --k) { doc.undo(); assert.equal(JSON.stringify(doc.project), snaps[k]); }
  assert.equal(doc.undo(), false);
  for (let k = 1; k <= 3; ++k) { doc.redo(); assert.equal(JSON.stringify(doc.project), snaps[k]); }
  doc.undo(); doc.change('新動作', q => E.setTrack(q, v, {vol: -3}));
  assert.equal(doc.canRedo, false, '做了新動作就不能重做');
});

test('專案格式檢查：壞的數字、指錯的音檔、未來的版本都擋下來', () => {
  const {p, v} = base();
  check(p);
  const bad = [
    q => { q.format = 'x'; }, q => { q.version = VERSION + 1; }, q => { q.rate = 44100; }, q => { q.bpm = 0; },
    q => { track(q, v).clips[0].source = 'nope'; }, q => { track(q, v).clips[0].length = R * 9; }, q => { track(q, v).clips[0].at = -1; },
    q => { track(q, v).pan = 2; }, q => { track(q, v).chain = [{id: 'eq', on: true, values: {}}]; }, q => { track(q, v).chain = [{id: 'nope', on: true, values: {}}]; },
    q => { q.tracks.push(structuredClone(q.tracks[0])); }, q => { q.sources.a.channels = 3; }
  ];
  for (const f of bad) { const q = structuredClone(p); f(q); assert.throws(() => check(q), /專案檔損壞/, f.toString()); }
  assert.throws(() => migrate('{"format":"other"}'));
  assert.equal(projectFrames(p), R * 4);
  assert.equal(snap(R * .26, 120, R, true), R * .5); assert.equal(snap(R * .24, 120, R, true), 0); assert.equal(snap(1234.4, 120, R, false), 1234);
});

test('草稿：存了再用新的 DraftStore 讀（等於重新整理頁面），專案和聲音逐樣本相同；沒用的音檔會清掉', async () => {
  const {p, v, audio} = base(), kv = new MemoryKV();
  E.applyPreset(p, v, 'pitchy');
  await new DraftStore(kv).save(p, id => audio.get(id));
  const got = await new DraftStore(kv).load();
  const want = structuredClone(p); delete want.sources.b; // b 沒有片段在用，不存
  assert.equal(JSON.stringify(got.project), JSON.stringify(want));
  for (const id of ['bk', 'a']) { const a = audio.get(id); for (let c = 0; c < a.length; ++c) assert.deepEqual(got.audio.get(id)[c], a[c]); }
  assert.equal((await kv.keys()).filter(k => k.startsWith('src:')).length, 2);
  // 再刪掉 a 的片段 → 只剩伴奏的音檔
  const q = structuredClone(p); track(q, v).clips = [];
  await new DraftStore(kv).save(q, id => audio.get(id));
  assert.deepEqual((await kv.keys()).filter(k => k.startsWith('src:')), ['src:bk']);
  assert.equal(Object.keys((await new DraftStore(kv).load()).project.sources).join(), 'bk');
  assert.deepEqual(await new DraftStore(new MemoryKV()).load(), {empty: true});
});

test('草稿：空間不足或寫到一半中斷，丟出清楚的錯誤，上一份草稿仍然完整可讀', async () => {
  const {p, v, audio} = base();
  const kv = new MemoryKV(), store = new DraftStore(kv);
  await store.save(p, id => audio.get(id));
  const good = JSON.stringify((await new DraftStore(kv).load()).project);
  // 新錄一段很長的音檔，空間不夠
  kv.quota = kv.size() + 1000;
  const q = structuredClone(p), big = [new Float32Array(R * 10)];
  E.addSource(q, 'big', {frames: R * 10, channels: 1}); E.addClip(q, v, 'big', 0);
  const all = id => id === 'big' ? big : audio.get(id);
  await assert.rejects(store.save(q, all), e => e.code === 'quota');
  assert.equal(JSON.stringify((await new DraftStore(kv).load()).project), good);
  // 換專案那一步失敗（第 2 次寫入），舊的還在
  kv.quota = Infinity; kv.failNext = 2;
  await assert.rejects(store.save(q, all), e => e.code === 'write');
  assert.equal(JSON.stringify((await new DraftStore(kv).load()).project), good);
  await store.save(q, all);
  assert.equal((await new DraftStore(kv).load()).project.sources.big.frames, R * 10);
});

test('草稿：內容壞掉（截斷、校驗不符、版本不對、音檔不見、音檔長度不對）不硬開，壞檔另外留著', async () => {
  const {p, audio} = base();
  const cases = {
    截斷: kv => kv.map.set(KEY, kv.map.get(KEY).slice(0, 200)),
    校驗不符: kv => { const w = JSON.parse(kv.map.get(KEY)); w.json = w.json.replace('"bpm":120', '"bpm":121'); kv.map.set(KEY, JSON.stringify(w)); },
    版本不對: kv => { const w = JSON.parse(kv.map.get(KEY)); w.json = w.json.replace(`"version":${VERSION}`, '"version":99'); w.sum = checksum(w.json); kv.map.set(KEY, JSON.stringify(w)); },
    音檔不見: kv => kv.map.delete('src:a'),
    音檔長度不對: kv => kv.map.set('src:a', new ArrayBuffer(12)),
    不是JSON: kv => kv.map.set(KEY, '\u0000\u0001garbage')
  };
  for (const [name, breakIt] of Object.entries(cases)) {
    const kv = new MemoryKV();
    await new DraftStore(kv).save(p, id => audio.get(id));
    const before = kv.map.get(KEY);
    breakIt(kv);
    const r = await new DraftStore(kv).load();
    assert.equal(r.error, 'corrupt', name);
    const broken = (await kv.keys()).filter(k => k.startsWith('broken:'));
    assert.equal(broken.length, 1, `${name} 壞檔要留著`);
    assert.deepEqual(await new DraftStore(kv).load(), {empty: true}, `${name} 之後可以重新開始`);
    assert.ok(before);
  }
});

test('草稿：連續改動時兩次存檔重疊，也不會刪掉對方要用的音檔', async () => {
  const {p, v, audio} = base(), kv = new MemoryKV(), store = new DraftStore(kv);
  // 讓寫入變慢，製造重疊
  const put = kv.put.bind(kv); kv.put = async (k, x) => { await new Promise(r => setTimeout(r, k === 'project' ? 20 : 1)); return put(k, x); };
  const a = structuredClone(p); E.addSource(a, 'x', {frames: 100, channels: 1}); E.addClip(a, v, 'x', 0);
  const b = structuredClone(p); // 沒有 x
  const all = id => id === 'x' ? [new Float32Array(100)] : audio.get(id);
  await store.save(b, all); // 先存過一次（實際使用時一定是這樣）
  await Promise.all([store.save(b, all), store.save(a, all)]);
  const r = await new DraftStore(kv).load();
  assert.ok(r.project, JSON.stringify(r));
  assert.ok(r.project.sources.x && r.audio.get('x'), '最後一次存的是 a，x 要在');
});
