// SPDX-License-Identifier: AGPL-3.0-only
// 手機版不需要瀏覽器的部分：示範伴奏、對拍微調、認出 App 內建瀏覽器。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {demoBacking, DEMO_SECONDS} from '../src/core/demo.mjs';
import {emptyProject, check, track} from '../src/core/project.mjs';
import * as E from '../src/core/edit.mjs';
import {isInApp} from '../src/ui/mobile.mjs';

test('示範伴奏：立體聲、不爆音、不是靜音、頭尾乾淨、每次一樣', () => {
  const [L, R] = demoBacking(48000), again = demoBacking(48000)[0];
  assert.equal(L.length, Math.round(DEMO_SECONDS * 48000)); assert.equal(R.length, L.length);
  let peak = 0, sum = 0, same = 0;
  for (let i = 0; i < L.length; ++i) { peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i])); sum += L[i] ** 2; if (L[i] === R[i]) ++same; assert.equal(L[i], again[i]); }
  assert.ok(peak < .7 && peak > .1, `峰值 ${peak}`); assert.ok(Math.sqrt(sum / L.length) > .02); assert.ok(same < L.length / 2);
  assert.ok(Math.abs(L[0]) < 1e-3 && Math.abs(L.at(-1)) < 1e-3);
});
test('對拍微調：提早、延後都在音檔範圍內，回到原點內容位置不變', () => {
  const p = emptyProject('t'), id = p.tracks[1].id;
  E.addSource(p, 's', {frames: 48000, channels: 1}); E.addClip(p, id, 's', 0);
  const lag = c => c.at - c.offset;
  E.nudgeTrack(p, id, -960); check(p); assert.equal(lag(track(p, id).clips[0]), -960);
  E.nudgeTrack(p, id, 960); check(p); assert.equal(lag(track(p, id).clips[0]), 0);
  E.nudgeTrack(p, id, 960); check(p); assert.equal(lag(track(p, id).clips[0]), 960);
  E.nudgeTrack(p, id, -1e9); check(p);
});
test('認出 App 內建瀏覽器', () => {
  const ios = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) ', and = 'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) ';
  for (const ua of [ios + 'Mobile/15E148 Twitter for iPhone/10.70', ios + 'Mobile/15E148', ios + 'Mobile/15E148 Instagram 350.0', ios + 'Version/18.1 Mobile/15E148 Safari/604.1 Line/14.1', and.replace('Pixel 8', 'Pixel 8; wv') + 'Version/4.0 Chrome/140.0 Mobile Safari/537.36']) assert.ok(isInApp(ua), ua);
  for (const ua of [ios + 'Version/18.1 Mobile/15E148 Safari/604.1', ios + 'CriOS/140.0 Mobile/15E148 Safari/604.1', and + 'Chrome/140.0.0.0 Mobile Safari/537.36', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15']) assert.ok(!isInApp(ua), ua);
});
