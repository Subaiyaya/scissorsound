// SPDX-License-Identifier: AGPL-3.0-only
// 五種語言：欄位齊全、大括號一致、不混到別的文字，以及語言偵測的優先順序。
import test from 'node:test';
import assert from 'node:assert/strict';
import {LANGS, LANG_ORDER, matchLang, pickLang} from '../../web/app/lang.mjs';
import {STUDIO} from '../src/ui/strings.mjs';
import {MOBILE} from '../src/ui/mobile-strings.mjs';

const flat = (o, at = '') => typeof o === 'string' ? [[at, o]] : Object.entries(o).flatMap(([k, v]) => flat(v, `${at}.${k}`));
const holes = s => (s.match(/\{[a-c]\}/g) ?? []).sort().join();
for (const [name, table] of Object.entries({LANGS, STUDIO, MOBILE})) test(`${name} 五語齊全`, () => {
  assert.deepEqual(Object.keys(table).sort(), [...LANG_ORDER].sort());
  const base = new Map(flat(table['zh-TW']));
  for (const id of LANG_ORDER) {
    const mine = flat(table[id]);
    assert.deepEqual(mine.map(([k]) => k).sort(), [...base.keys()].sort(), id);
    for (const [k, v] of mine) {
      assert.ok(v.trim(), `${id}${k} 是空的`);
      assert.equal(holes(v), holes(base.get(k)), `${id}${k} 大括號`);
      if (id === 'en') assert.doesNotMatch(v, /[\u3000-\u30ff\u3400-\u9fff\uac00-\ud7af\uff00-\uffef]/, `en${k}`);
      if (id === 'ko') assert.doesNotMatch(v, /[\u3000-\u30ff\u3400-\u9fff\uff00-\uffef]/, `ko${k}`);
      if (id !== 'ja') assert.doesNotMatch(v, /[\u3041-\u30fa]/, `${id}${k} 混到日文`);
      if (id !== 'ko') assert.doesNotMatch(v, /[\uac00-\ud7af]/, `${id}${k} 混到韓文`);
      if (id === 'zh-CN') assert.doesNotMatch(v, /[錄聲軌點開關個這裡說時間後門級續體數變頻齒現從過讓還對嗎]/, `zh-CN${k} 混到繁體`);
    }
  }
});
test('語言偵測', () => {
  for (const [want, got] of [['en-US', 'en'], ['ja-JP', 'ja'], ['ko', 'ko'], ['zh-tw', 'zh-TW'], ['zh-cn', 'zh-CN'], ['zh-Hans', 'zh-CN'], ['zh-SG', 'zh-CN'], ['zh-Hant-HK', 'zh-TW'], ['zh', 'zh-TW'], ['zh_CN', 'zh-CN'], ['fr', null], ['', null], [null, null]]) assert.equal(matchLang(want), got, String(want));
  assert.equal(pickLang('ko', 'ja', ['en']), 'ko');
  assert.equal(pickLang(null, 'ja', ['en']), 'ja');
  assert.equal(pickLang('xx', null, ['en-US', 'ja']), 'en');
  assert.equal(pickLang(null, null, ['fr-FR', 'de']), 'en');
  assert.equal(pickLang(null, null, undefined), 'en');
});
