// SPDX-License-Identifier: AGPL-3.0-only
// 進入點：把網頁裡打包好的 WASM、背景程式交給瀏覽器平台，再開錄音室。桌機版會有自己的進入點。
import {browserPlatform} from './platform/browser.mjs';
import {startStudio} from './ui/app.mjs';
import {isPhone} from './ui/mobile.mjs';
import {ORDER} from '../../web/app/tools.mjs';
import {pickLang, savedLang, keepLang} from '../../web/app/lang.mjs';

const text = id => document.getElementById(id).textContent;
const bytes = id => Uint8Array.from(atob(text(id).trim()), c => c.charCodeAt(0));
const wasm = Object.fromEntries(ORDER.map(id => [id, bytes(`core-${id}`)]));
const art = Object.fromEntries(ORDER.map(id => [id, text(`art-${id}`).trim()]));
const q = new URLSearchParams(location.search);
// 自動測試用：?loopback=樣本數 把播放接回錄音（不碰真的麥克風）；?nostorage 模擬不能存草稿。
const test = {};
if (q.has('loopback')) test.loopback = Number(q.get('loopback'));
if (q.has('nostorage')) test.noStorage = true;
if (q.has('mute')) test.gain = 0;
const validMode = v => v === 'full' || v === 'simple' ? v : null;
const savedMode = () => {
  if (test.noStorage) return null;
  try { return validMode(localStorage.getItem('ss-ui-mode')); } catch { return null; }
};
const keepMode = m => {
  if (test.noStorage || !validMode(m)) return;
  try { localStorage.setItem('ss-ui-mode', m); } catch {}
};
const platform = browserPlatform({wasm, code: {worker: text('code-worker'), mixer: text('code-mixer'), recorder: text('code-recorder')}, test, phone: isPhone()});
const lang = pickLang(q.get('lang'), savedLang(), navigator.languages ?? [navigator.language]);
startStudio(platform, {art, eqModule: wasm.eq, demo: () => new Blob([bytes('demo-voice')], {type: 'audio/mpeg'}), lang, onLang: keepLang, savedMode: savedMode(), onMode: keepMode}).then(s => { window.__studio = s; }, e => {
  document.body.insertAdjacentHTML('beforeend', `<p class="fatal" role="alert">${String(e?.message ?? e).replace(/</g, '&lt;')}</p>`);
  console.error(e);
});
