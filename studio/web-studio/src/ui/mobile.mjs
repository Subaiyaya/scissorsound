// SPDX-License-Identifier: AGPL-3.0-only
// 手機版畫面。引擎、草稿、錄音、匯出都和桌機版同一份（app.mjs 傳進來的 host），這裡只負責直式的畫面與手指操作。
import {fill} from './strings.mjs';
import {MOBILE} from './mobile-strings.mjs';
import {TOOLS} from '../../../web/app/tools.mjs';
import {track, projectFrames, newId, emptyProject, MAX_VOCALS} from '../core/project.mjs';
import * as E from '../core/edit.mjs';
import {activeSlots, trackKey} from '../core/engine.mjs';
import {assemble, peaks, beatFrames, PEAK_HOP} from '../core/timeline.mjs';
import {demoBacking} from '../core/demo.mjs';

const RATE = 48000, MAX_REC = 12 * 60 * RATE, HEAVY = 300e6, NUDGE_MS = 20;
export const isPhone = () => matchMedia('(max-width: 900px)').matches || (matchMedia('(pointer: coarse)').matches && matchMedia('(max-width: 1100px)').matches);
// 別的 App 裡面的瀏覽器：X、Instagram、Facebook、LINE……，或 iOS 上沒有 Safari 字樣的內嵌網頁。
export const isInApp = ua => /Twitter|Instagram|FBAN|FBAV|FB_IAB|Threads|Barcelona|\bLine\/|KAKAOTALK|NAVER\(|MicroMessenger|TikTok|musical_ly|Bytedance|Snapchat|Discord|; wv\)/i.test(ua) || (/iPhone|iPad|iPod/.test(ua) && !/Safari\//.test(ua));
// 核心都是 SIMD 版的 WASM；太舊的手機（iOS 16.4 以前）跑不動，先說清楚。
const canRun = () => {
  try { return !!window.AudioWorkletNode && !!window.OfflineAudioContext && WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11])); } catch { return false; }
};
const esc = s => String(s).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
const clock = s => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.floor(Math.max(0, s) % 60)).padStart(2, '0')}`;
const db = v => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`;
const icon = {
  play: 'M7 5v14l12-7z', pause: 'M6 5h4v14H6zm8 0h4v14h-4z', rewind: 'M6 5h2.5v14H6zm3.5 7 9.5 6.5V5.5z', stop: 'M6 6h12v12H6z',
  note: 'M12 3v10.55A4 4 0 1 0 14 17V7h4V3h-6z', mic: 'M12 2a3.5 3.5 0 0 0-3.5 3.5v6a3.5 3.5 0 0 0 7 0v-6A3.5 3.5 0 0 0 12 2zM5 11h2a5 5 0 0 0 10 0h2a7 7 0 0 1-6 6.93V21h3v2H8v-2h3v-3.07A7 7 0 0 1 5 11z',
  file: 'M5 3h9l5 5v13H5zm8 1.5V9h4.5zM11 11v4H8.5l3.5 3.8 3.5-3.8H13v-4z', lock: 'M6 10V7a6 6 0 0 1 12 0v3h2v11H4V10zm3 0h6V7a3 3 0 0 0-6 0z',
  globe: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm6.9 6h-2.9a15 15 0 0 0-1.4-3.6A8 8 0 0 1 18.9 8zM12 4c.8 1.2 1.5 2.5 1.9 4h-3.8c.4-1.5 1.1-2.8 1.9-4zM4.3 14a8 8 0 0 1 0-4h3.4a17 17 0 0 0 0 4zm.8 2H8c.3 1.3.8 2.5 1.4 3.6A8 8 0 0 1 5.1 16zM8 8H5.1a8 8 0 0 1 4.3-3.6A15 15 0 0 0 8 8zm4 12c-.8-1.2-1.5-2.5-1.9-4h3.8c-.4 1.5-1.1 2.8-1.9 4zm2.3-6H9.7a15 15 0 0 1 0-4h4.6a15 15 0 0 1 0 4zm.3 5.6c.6-1.1 1.1-2.3 1.4-3.6h2.9a8 8 0 0 1-4.3 3.6zm1.7-5.6a17 17 0 0 0 0-4h3.4a8 8 0 0 1 0 4z',
  more: 'M5 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm7 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm7 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4z', undo: 'M9 5V1L3 7l6 6V9h5a4 4 0 0 1 0 8H7v3h7a7 7 0 0 0 0-14z'
};
const svg = name => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${icon[name]}"/></svg>`;

export function createMobile(h) {
  const {platform, engine, ui, art} = h;
  const root = document.getElementById('mapp'), inApp = isInApp(navigator.userAgent), able = canRun();
  let M = MOBILE[h.lang], before = false, more = null, wait = '', asked = false, dirty = true, demo = null, level = 0, ready = null, wasRec = false, active = false;
  const q = s => root.querySelector(s), P = h.project, dry = new Map();

  // ===== 狀態 =====
  const filled = () => P().tracks.some(t => t.clips.length);
  const mixed = () => P().tracks.filter(t => t.clips.length && activeSlots(t).length);
  const target = () => { const v = h.vocals(), s = v.find(t => t.id === ui.sel); return s ?? v[0]; }; // 錄音與一鍵混音對象：選到的人聲軌
  const total = () => Math.max(engine.exportFrames(P()), ui.rec ? Math.ceil((Math.max(ui.rec.from, ui.pos) + 5 * RATE) / (20 * RATE)) * 20 * RATE : 0, RATE);

  // ===== 原音／混音：原音另外放一份進混音器，切換只是換推子，馬上聽得到，也不會動到匯出 =====
  function mixTracks(p) {
    return p.tracks.flatMap(({id, vol, pan, mute, solo}) => {
      const raw = before && dry.has(id);
      return [{id, vol, pan, mute: mute || raw, solo}, ...(dry.has(id) ? [{id: `${id}#dry`, vol, pan, mute: mute || !raw, solo}] : [])];
    });
  }
  function syncDry() {
    if (!h.audioOn) return;
    const p = P(), want = new Map((before ? mixed() : []).map(t => [t.id, t]));
    for (const id of [...dry.keys()]) if (!track(p, id)?.clips.length) { dry.delete(id); platform.audio.toMixer({type: 'remove', id: `${id}#dry`}); }
    for (const [id, t] of want) {
      const bare = {...t, chain: []}, key = trackKey(bare, p);
      if (dry.get(id) === key) continue;
      const {channels, frames} = JSON.parse(key), src = Object.fromEntries(t.clips.map(c => [c.source, engine.sources.get(c.source)]));
      const data = assemble(t.clips, src, p.sources, frames, channels, RATE);
      platform.audio.toMixer({type: 'audio', id: `${id}#dry`, data}, data.map(x => x.buffer));
      dry.set(id, key);
    }
  }
  function clearDry() {
    before = false;
    if (!h.audioOn) { dry.clear(); return; }
    for (const id of [...dry.keys()]) { dry.delete(id); platform.audio.toMixer({type: 'remove', id: `${id}#dry`}); }
  }
  async function setBefore(on) {
    before = on;
    await h.ensureAudio();
    syncDry(); h.sendParams(); paintNow();
  }

  // ===== 播放 =====
  async function play() {
    if (!await h.ensureAudio()) return;
    syncDry();
    if (ui.pos >= engine.exportFrames(P()) - RATE / 20) ui.pos = 0;
    await h.play(ui.pos);
    h.sendParams();
  }
  const settled = async () => { for (;;) { await engine.sync(P()); if (P().tracks.every(t => engine.current.get(t.id) === trackKey(t, P()))) return; } };

  // ===== 示範 =====
  // 進來就先解開（12 秒，很小），點下去才不用等，卡片上也畫得出真的波形。
  const demoReady = () => demo ??= platform.files.decode(h.demo()).then(voice => ({voice, band: demoBacking(RATE)}));
  async function runDemo() {
    if (wait) return;
    wait = 'demo'; paintNow();
    try {
      if (!await h.ensureAudio()) return;
      const {voice, band} = await demoReady(), a = newId('s'), b = newId('s');
      engine.addSource(a, band.map(x => x.slice())); h.sourcePeaks.set(a, peaks(band));
      engine.addSource(b, voice.map(x => x.slice())); h.sourcePeaks.set(b, peaks(voice));
      before = false;
      h.change('demo', p => {
        fresh(p); p.demo = true; p.name = M.demoName;
        E.addSource(p, a, {frames: band[0].length, channels: 2, name: 'demo-backing'}); E.addSource(p, b, {frames: voice[0].length, channels: voice.length, name: 'demo-voice'});
        E.addClip(p, 'backing', a, 0, 'demo-backing'); E.addClip(p, p.tracks[1].id, b, 0, 'demo-voice');
        p.tracks[0].vol = -5; p.tracks[1].vol = 4; // 歌聲要站在伴奏前面
        E.applyPreset(p, p.tracks[1].id, 'auto');
      });
      ui.sel = h.vocals()[0].id; ui.pos = 0;
      await settled();
      wait = ''; scrollTo(0, 0);
      await play();
    } catch (e) { console.warn(e); toast(h.S.renderFail, 7000); } finally { wait = ''; paintNow(); }
  }
  function fresh(p) { const n = emptyProject(''); Object.assign(p, {name: '', tracks: n.tracks, sources: {}, metronome: false, demo: false}); }
  function clearAll() {
    if (ui.playing) h.stop();
    h.change('new', fresh);
    ui.sel = h.vocals()[0].id; ui.pos = 0; before = false; more = null;
    paintNow(); scrollTo(0, 0); toast(M.cleared, 7000, true);
  }

  // ===== 匯入 =====
  async function bring(id) {
    const files = await platform.files.pick();
    if (!files.length) return;
    if (ui.playing) h.stop();
    if (P().demo && filled()) h.change('new', fresh); // 示範和自己的歌不混在一起
    const to = id === 'backing' ? 'backing' : track(P(), id)?.id ?? h.vocals()[0].id;
    const old = track(P(), to).clips.at(-1)?.id;
    await h.importFiles(files.slice(0, 1), to, 0);
    const now = track(P(), to)?.clips.at(-1);
    if (!now || now.id === old) return; // 檔案打不開：原本的聲音留著
    ui.pos = 0;
    if (to !== 'backing') h.doc().quiet(p => { const t = track(p, to); t.clips = [t.clips.at(-1)]; t.nudge = 0; t.recorded = false; }); // 換檔案＝整軌換掉
    if (heavy()) toast(M.long, 9000);
    paintNow();
  }
  // 音檔、混音器、預覽各要一份，超過約 300 MB 的原始聲音就先提醒，不擋。
  const heavy = () => Object.values(P().sources).reduce((n, s) => n + s.frames * s.channels * 4, 0) > HEAVY;

  // ===== 錄音 =====
  async function askRecord() {
    if (ui.rec) return stopRecord();
    if (P().demo) h.change('new', fresh), ui.sel = h.vocals()[0].id, ui.pos = 0;
    if (platform.audio.micMissing()) return micFail('nosecure');
    if (ui.playing) h.stop();
    if (ui.pos >= projectFrames(P()) - RATE / 20) ui.pos = 0;
    if (asked) return record();
    const t = target();
    sheet(`<h2>${esc(M.recTitle)}</h2><p>${esc(M.recHead)}</p><p class="m-soft">${esc(fill(M.recInto, name(t), clock(ui.pos / RATE)))}</p>
      <label class="m-check"><input type="checkbox" id="mOpen"${ui.processing ? ' checked' : ''}><span>${esc(M.recOpen)}</span></label>
      <button type="button" class="m-btn red big" data-act="rec-go">${svg('mic')}<span>${esc(h.S.startRec)}</span></button>`);
  }
  async function record() {
    asked = true;
    const id = target().id;
    if (!track(P(), id).arm) h.change('arm', p => { for (const t of p.tracks) t.arm = t.id === id; });
    ui.sel = id; before = false;
    platform.audio.keepAwake(true);
    await h.record();
    if (!ui.rec) platform.audio.keepAwake(false);
    paintNow();
  }
  // 麥克風開好、還沒開始錄：第一次先用瀏覽器回報的延遲當起點（常偏小，之後可用「對拍」微調）。
  function micReady() {
    const g = platform.audio.guessMs();
    if (!P().latencyMs && g > 0) h.doc().quiet(p => { p.latencyMs = Math.min(300, g); });
  }
  async function stopRecord() {
    const id = ui.rec?.track, take = await h.stopRecording();
    platform.audio.closeMic(); platform.audio.keepAwake(false);
    if (take) { h.doc().quiet(p => { track(p, id).nudge = 0; track(p, id).recorded = true; }); toast(M.took, 7000, true); }
    paintNow();
  }
  function micFail(code) {
    platform.audio.closeMic(); platform.audio.keepAwake(false); toast('');
    const body = inApp ? M.micApp : code === 'denied' ? M.micDenied : code === 'nosecure' ? M.micApp : M.micNone;
    sheet(`<h2>${esc(M.micTitle)}</h2><p id="mMicTip">${esc(body)}</p>
      ${inApp || code === 'nosecure' ? `<button type="button" class="m-btn yellow big" data-act="copy">${esc(M.copy)}</button>` : ''}
      <button type="button" class="m-btn big" data-act="sheet-vocal">${svg('file')}<span>${esc(M.vocal)}</span></button>
      ${filled() ? '' : `<button type="button" class="m-btn big" data-act="sheet-demo">${svg('play')}<span>${esc(M.demoGo)}</span></button>`}`);
  }
  async function copyLink() {
    let ok = false;
    try { await navigator.clipboard.writeText(location.href); ok = true; } catch {
      const t = Object.assign(document.createElement('textarea'), {value: location.href}); q('dialog').append(t); t.select();
      try { ok = document.execCommand('copy'); } catch { /* 都不行就算了 */ } t.remove();
    }
    if (ok) { q('dialog').close(); toast(M.copied, 6000); }
  }

  // ===== 匯出 =====
  async function runExport() {
    if (wait) return;
    if (ui.playing) h.stop();
    if (!await h.ensureAudio()) return;
    wait = 'export'; ready = null; platform.audio.keepAwake(true);
    sheet(`<h2>${esc(h.S.exportTitle)}</h2><p id="mExp" role="status">${esc(fill(h.S.exporting, 0))}</p><div class="m-prog"><i id="mExpBar"></i></div><p class="m-soft">${esc(h.S.exportNote)}</p>`, true);
    try {
      const w = await h.renderWav(v => { const e = q('#mExp'); if (e) { e.textContent = fill(h.S.exporting, Math.round(v * 100)); q('#mExpBar').style.width = `${v * 100}%`; } });
      if (!w) { sheet(`<h2>${esc(h.S.exportTitle)}</h2><p>${esc(h.S.nothing)}</p>`); return; }
      ready = {...w, share: platform.files.shareable(w.name, w.bytes)};
      sheet(`<h2>${esc(M.ready)}</h2><p class="m-meta">${esc(fill(M.readyMeta, clock(w.seconds), (w.bytes.length / 1e6).toFixed(1)))}</p>
        ${ready.share ? `<button type="button" class="m-btn yellow big" data-act="share">${esc(M.share)}</button>` : ''}
        <button type="button" class="m-btn big${ready.share ? '' : ' yellow'}" data-act="download">${svg('file')}<span>${esc(h.S.exportGo)}</span></button>
        <p id="mSaved" role="status"></p>${inApp ? `<p class="m-soft">${esc(M.saveApp)}</p>` : ''}<p class="m-soft">${esc(w.note)}</p>`);
    } catch (e) { console.warn(e); sheet(`<h2>${esc(h.S.exportTitle)}</h2><p>${esc(M.exportFail)}</p>`); }
    finally { wait = ''; platform.audio.keepAwake(false); paintNow(); }
  }

  // ===== 底部彈出的紙條 =====
  function sheet(html, locked = false) {
    const d = q('dialog');
    d.dataset.locked = locked ? '1' : '';
    d.innerHTML = `<div class="m-sheet">${html}${locked ? '' : `<button type="button" class="m-btn plain" data-act="sheet-close">${esc(h.S.close)}</button>`}</div>`;
    if (!d.open) d.showModal();
  }
  let toastTimer = 0;
  function toast(msg, ms = 4200, undo = false) {
    const t = q('.m-toast');
    clearTimeout(toastTimer);
    t.hidden = !msg;
    t.innerHTML = msg ? `<span>${esc(msg)}</span>${undo ? `<button type="button" data-act="undo">${esc(h.S.undo)}</button>` : ''}` : '';
    if (msg) toastTimer = setTimeout(() => { t.hidden = true; }, ms);
  }

  // ===== 畫面 =====
  const name = t => { const s = P().sources[t.clips[0]?.source]?.name; return t.name || (s === 'demo-voice' ? M.demoVoice : s === 'demo-backing' ? M.demoBand : t.kind === 'backing' && s ? s : h.trackName(t)); };
  root.innerHTML = `<header class="m-top"><span class="brand-logo" aria-label="ScissorSound"><b>Scissor</b><b>Sound</b></span>
      <button type="button" class="m-lock" data-act="lock">${svg('lock')}<span></span></button>
      <button type="button" class="m-mode" data-act="mode-full"><span class="m-mode-lbl"></span></button>
      <label class="m-lang">${svg('globe')}<select id="mLang"></select></label></header>
    <main class="m-main"></main><footer class="m-dock"></footer><div class="m-toast" role="status" aria-live="polite" hidden></div><dialog class="m-dlg"></dialog>`;

  function start(S) {
    return `${able && platform.audio.micMissing() ? `<p class="m-note" id="mMicBar">${esc(M.micBar)}</p>` : ''}
      <section class="m-hero"><img class="m-pal a" src="${art.glue}" alt=""><img class="m-pal b" src="${art.ess}" alt="">
        <h1><span>${esc(M.head1)}</span><span>${esc(M.head2)}</span></h1><p>${esc(M.lead)}</p></section>
      <button type="button" class="m-demo" data-act="demo"${wait || !able ? ' disabled' : ''}><canvas aria-hidden="true"></canvas>
        <span class="m-demo-row"><i class="m-demo-ico">${svg('play')}</i><span><b>${esc(wait === 'demo' ? M.demoWait : M.demoGo)}</b><small>${esc(M.demoSub)}</small></span></span></button>
      <h2 class="m-own">${esc(M.own)}</h2>
      <div class="m-ways"><button type="button" class="m-way mint" data-act="backing">${svg('note')}<span>${esc(M.backing)}</span></button>
        <button type="button" class="m-way peach" data-act="vocal">${svg('file')}<span>${esc(M.vocal)}</span></button>
        <button type="button" class="m-way red" data-act="rec">${svg('mic')}<span>${esc(M.record)}</span></button></div>
      <p class="m-fine">${esc(S.exportNote)}<br>${esc(h.L.demoCredit)}</p>`;
  }
  function card(t, S) {
    const isV = t.kind === 'vocal', has = t.clips.length || ui.rec?.track === t.id, on = isV && t.id === target()?.id, n = esc(name(t)), open = more === t.id;
    return `<section class="m-track${on ? ' on' : ''}${t.mute ? ' off' : ''}" data-track="${t.id}" style="--t-color:${t.color}">
      <div class="m-tr-top"><button type="button" class="m-tr-name" data-act="pick"${isV ? ` aria-pressed="${on}"` : ' tabindex="-1"'}><span class="m-tag">${esc(h.trackTag(t))}</span><b>${n}</b></button>
        <button type="button" class="m-ico" data-act="more" aria-expanded="${open}" aria-label="${esc(M.more)}">${svg('more')}</button></div>
      ${has ? `<div class="m-wave" data-act="seek"><canvas aria-hidden="true"></canvas><i class="m-live" hidden></i><i class="m-ph"></i></div>
      <div class="m-tr-bot"><button type="button" class="m-ms" data-act="mute" aria-pressed="${t.mute}" aria-label="${esc(S.muteTip)}">${esc(S.mute)}</button>
        <button type="button" class="m-ms solo" data-act="solo" aria-pressed="${t.solo}" aria-label="${esc(S.soloTip)}">${esc(S.solo)}</button>
        <input type="range" class="ss-range" data-act="vol" min="-36" max="6" step="0.5" value="${t.vol}" aria-label="${esc(fill(S.vol, name(t)))}"><output>${db(t.vol)}</output></div>`
      : `<div class="m-tr-empty">${isV ? `<button type="button" class="m-btn red" data-act="rec-here">${svg('mic')}<span>${esc(S.rec)}</span></button>` : ''}<button type="button" class="m-btn" data-act="load">${svg('file')}<span>${esc(isV ? M.vocal : M.backing)}</span></button></div>`}
      ${open ? `<div class="m-tr-more"><label class="m-pan"><span>${esc(M.pan)}</span><input type="range" class="ss-range" data-act="pan" min="-50" max="50" step="1" value="${Math.round(t.pan * 50)}" aria-label="${esc(fill(S.pan, name(t)))}"></label>
        ${isV && t.clips.length ? `<div class="m-nudge"><span>${esc(M.timing)}</span><button type="button" class="m-btn" data-act="early">${esc(M.earlier)}</button><output>${(t.nudge ?? 0) > 0 ? '+' : ''}${t.nudge ?? 0} ms</output><button type="button" class="m-btn" data-act="late">${esc(M.later)}</button></div>` : ''}
        <div class="m-pair">${has ? `<button type="button" class="m-btn" data-act="load">${esc(M.replace)}</button><button type="button" class="m-btn" data-act="wipe">${esc(M.clear)}</button>` : ''}
        ${isV && h.vocals().length > 1 ? `<button type="button" class="m-btn" data-act="remove">${esc(S.removeTrack)}</button>` : ''}</div></div>` : ''}</section>`;
  }
  function mixPanel(S) {
    const vs = h.vocals().filter(t => t.clips.length), t = target(), sc = h.L.scenes;
    if (!vs.length) return `<section class="m-mix"><h2>${esc(M.mix)}</h2><p class="m-soft">${esc(M.mixNone)}</p></section>`;
    const st = ui.busy[t.id], busy = st?.busy && t.clips.length;
    return `<section class="m-mix"><div class="m-mix-h"><h2>${esc(M.mix)}</h2><span class="m-soft" role="status">${busy ? esc(h.busyText(st)) : t.preset ? esc(sc[t.preset][1]) : esc(M.mixHint)}</span></div>
      ${vs.length > 1 ? `<div class="m-who" role="group" aria-label="${esc(M.mixWho)}">${vs.map(v => `<button type="button" data-act="who" data-id="${v.id}" aria-pressed="${v.id === t.id}" style="--t-color:${v.color}">${esc(name(v))}</button>`).join('')}</div>` : ''}
      <div class="m-chips" role="group" aria-label="${esc(M.mix)}">${Object.keys(sc).map(id => `<button type="button" data-act="preset" data-id="${id}" aria-pressed="${t.preset === id}"${t.clips.length ? '' : ' disabled'}>${esc(sc[id][0])}</button>`).join('')}</div>
      ${t.chain.length ? `<p class="m-soft m-chain-l">${esc(M.chain)}</p><div class="m-chain">${t.chain.map(s => `<button type="button" data-act="tool" data-id="${s.id}" aria-pressed="${s.on && !t.bypassAll}"><img src="${art[s.id]}" alt=""><span>${esc(h.L.tools[s.id].nick)}<small>${esc(TOOLS[s.id].name)}</small></span></button>`).join('')}</div>` : ''}</section>`;
  }
  function work(S) {
    const p = P(), full = h.vocals().length >= MAX_VOCALS;
    return `<div class="m-head">${p.demo ? `<b>${esc(M.demoNote)}</b>` : `<button type="button" class="m-btn" data-act="undo"${h.doc().canUndo && !ui.rec ? '' : ' disabled'}>${svg('undo')}<span>${esc(S.undo)}</span></button>`}
        <button type="button" class="m-btn${p.demo ? ' yellow' : ''}" data-act="over"${ui.rec ? ' disabled' : ''}>${esc(p.demo ? M.demoOwn : M.over)}</button></div>
      ${p.tracks.map(t => card(t, S)).join('')}
      ${p.demo ? '' : `<button type="button" class="m-add" data-act="add"${full || ui.rec ? ' disabled' : ''}>${esc(full ? S.addVocalFull : S.addVocalRow)}</button>`}
      ${mixPanel(S)}
      <button type="button" class="m-btn yellow big m-export" data-act="export"${filled() && !ui.rec && !wait ? '' : ' disabled'}>${esc(S.export)}<small>24-bit WAV</small></button>
      <p class="m-fine">${esc(S.exportNote)}<br>${esc(h.L.phone)}${p.demo ? `<br>${esc(h.L.demoCredit)}` : ''}</p>`;
  }
  function dock(S) {
    if (ui.rec) return `<div class="m-recbar"><b class="m-count" role="status"></b><span class="m-level"><i></i></span><button type="button" class="m-btn red big" data-act="rec">${svg('stop')}<span>${esc(M.recStop)}</span></button></div>`;
    return `${mixed().length ? `<div class="m-ab" role="group" aria-label="${esc(M.ab)}"><button type="button" data-act="before" aria-pressed="${before}">${esc(M.before)}</button><button type="button" data-act="after" aria-pressed="${!before}">${esc(M.after)}</button></div>` : ''}
      <div class="m-trans"><button type="button" class="m-play" data-act="play" aria-label="${esc(ui.playing ? S.pause : S.play)}">${svg(ui.playing ? 'pause' : 'play')}</button>
        <div class="m-seek"><span><b class="m-cur"></b><b class="m-tot"></b></span><input type="range" class="ss-range" data-act="seekbar" min="0" max="1000" step="1" value="0" aria-label="${esc(M.seek)}"></div>
        <button type="button" class="m-recbtn" data-act="rec" aria-label="${esc(S.rec)}"><i></i><span>${esc(S.rec)}</span></button></div>`;
  }
  const paint = () => { dirty = true; }; // 一格畫面最多重畫一次
  let hold = false; // 手指正在拉推桿：先不重畫，免得拉到一半被換掉
  const cache = new Map();
  function swap(sel, html) {
    if (cache.get(sel) === html) return false;
    const el = q(sel), keep = [...el.querySelectorAll('.m-chips,.m-chain,.m-who')].map(x => [x.className, x.scrollLeft]), act = document.activeElement?.closest?.('[data-act]'), id = act && el.contains(act) ? [act.dataset.act, act.dataset.id, act.closest('[data-track]')?.dataset.track] : null;
    cache.set(sel, html); el.innerHTML = html;
    for (const [c, x] of keep) { const n = el.getElementsByClassName(c)[0]; if (n) n.scrollLeft = x; }
    if (id) [...el.querySelectorAll(`[data-act="${id[0]}"]`)].find(x => x.dataset.id === id[1] && x.closest('[data-track]')?.dataset.track === id[2])?.focus({preventScroll: true});
    el.querySelectorAll('input[type=range]').forEach(range);
    return true;
  }
  const range = i => { i.style.setProperty('--attr-min', i.min); i.style.setProperty('--attr-max', i.max); i.style.setProperty('--control-value', i.value); };
  function paintNow() {
    if (hold) { dirty = true; return; }
    dirty = false;
    const S = h.S, home = !filled() && !ui.rec && h.vocals().length === 1;
    if (ui.playing) syncDry();
    root.classList.toggle('home', home); root.classList.toggle('rec', !!ui.rec);
    if (swap('.m-main', home ? start(S) : work(S))) { home ? demoWave() : waves(); }
    swap('.m-dock', home ? '' : dock(S));
    storage(S);
    tick();
  }
  function storage(S) {
    const msg = !able ? M.old : ui.storage === 'off' ? S.storageOff : ui.storage === 'full' ? S.storageFull : ui.storage === 'write' ? S.storageWrite : '';
    let el = q('.m-warn');
    if (!msg || (able && !filled())) { el?.remove(); return; }
    if (!el || !el.isConnected) { el = document.createElement('p'); el.className = 'm-warn'; el.setAttribute('role', 'alert'); q('.m-main').prepend(el); }
    el.textContent = msg;
  }
  // 波形：解析度壓在 1.5 倍以內，一張畫布約 100 KB，iOS 不會因為畫布吃光記憶體。
  function draw(cv, color, value) {
    const w = cv.clientWidth, hh = cv.clientHeight, dpr = Math.min(1.5, devicePixelRatio || 1);
    if (!w || !hh) return;
    cv.width = Math.round(w * dpr); cv.height = Math.round(hh * dpr);
    const g = cv.getContext('2d');
    g.scale(dpr, dpr); g.fillStyle = color;
    for (let x = 0; x < w; x += 3) { const v = Math.max(.02, Math.min(1, value(x / w, 3 / w))) * hh * .92; g.fillRect(x, (hh - v) / 2, 2, v); }
  }
  const loud = (pk, a, b) => { let m = 0; for (let k = Math.max(0, Math.floor(a / PEAK_HOP)); k <= b / PEAK_HOP && k < pk.hi.length; ++k) m = Math.max(m, pk.hi[k], -pk.lo[k]); return m; };
  let drawn = 0;
  function waves() {
    const all = drawn = total();
    for (const el of root.querySelectorAll('.m-wave')) {
      const t = track(P(), el.closest('[data-track]').dataset.track);
      draw(el.querySelector('canvas'), t.color, (x, w) => { let m = 0; for (const c of t.clips) { const a = x * all - c.at, pk = h.sourcePeaks.get(c.source); if (pk && a + w * all > 0 && a < c.length) m = Math.max(m, loud(pk, c.offset + Math.max(0, a), c.offset + Math.min(c.length, a + w * all))); } return m * 1.6; });
    }
  }
  function demoWave() {
    if (!able) return;
    demoReady().then(({voice}) => { const cv = q('.m-demo canvas'), pk = demoWave.pk ??= peaks(voice); if (cv) draw(cv, '#FFAD78', (x, w) => loud(pk, x * voice[0].length, (x + w) * voice[0].length) * 1.6); }).catch(() => {});
  }
  function tick() {
    const all = total(), at = Math.max(0, Math.min(1, ui.pos / all));
    if (ui.rec) {
      const r = ui.rec, left = r.from - ui.pos, c = q('.m-count');
      if (c) c.textContent = left > 0 ? String(Math.max(1, Math.ceil(left / beatFrames(P().bpm, RATE)))) : clock((ui.pos - r.from) / RATE);
      q('.m-recbar')?.classList.toggle('counting', left > 0);
      const lv = q('.m-level i'); if (lv) lv.style.width = `${Math.max(0, Math.min(100, (20 * Math.log10(Math.max(level, 1e-4)) + 60) / .6))}%`;
      const live = q(`[data-track="${r.track}"] .m-live`);
      if (live) { live.hidden = left > 0; live.style.left = `${r.from / all * 100}%`; live.style.width = `${Math.max(0, ui.pos - r.from) / all * 100}%`; }
      if (all !== drawn) waves();
      if (ui.pos - r.from > MAX_REC && !r.stopping) stopRecord();
    } else {
      const c = q('.m-cur'); if (c) { c.textContent = clock(ui.pos / RATE); q('.m-tot').textContent = clock(all / RATE); }
      const s = q('[data-act="seekbar"]'); if (s && !hold) { s.value = Math.round(at * 1000); range(s); }
    }
    for (const el of root.querySelectorAll('.m-ph')) el.style.left = `${at * 100}%`;
  }
  function step() {
    if (!active) return;
    if (!!ui.rec !== wasRec) { wasRec = !!ui.rec; dirty = true; }
    if (dirty) paintNow(); else if (ui.playing) tick();
  }

  // ===== 手指 =====
  const acts = {
    demo: runDemo, backing: () => bring('backing'), vocal: () => bring(h.vocals()[0].id), rec: askRecord, export: runExport, lock: () => toast(h.S.localTip, 5000),
    'mode-full': () => { if (!wait) h.setMode('full'); },
    play: () => ui.playing ? h.stop() : play(), before: () => setBefore(true), after: () => setBefore(false),
    over: clearAll, undo: () => { toast(''); if (ui.rec || !h.doc().undo()) return; if (ui.playing) h.stop(); h.afterHistory(); },
    add: () => { let id; h.change('track', p => { const t = E.addVocal(p); if (!t) return false; id = t.id; }); if (id) ui.sel = id; paintNow(); q(`[data-track="${id}"]`)?.scrollIntoView({block: 'center', behavior: 'smooth'}); },
    pick: (b, id) => { if (track(P(), id).kind === 'vocal') { ui.sel = id; paintNow(); } }, who: b => { ui.sel = b.dataset.id; paintNow(); },
    more: (b, id) => { more = more === id ? null : id; paintNow(); },
    mute: (b, id) => { h.change('mute', p => { track(p, id).mute = !track(p, id).mute; }); h.sendParams(); paintNow(); },
    solo: (b, id) => { h.change('solo', p => { track(p, id).solo = !track(p, id).solo; }); h.sendParams(); paintNow(); },
    'rec-here': (b, id) => { ui.sel = id; askRecord(); }, load: (b, id) => bring(id),
    wipe: (b, id) => { h.change('clear', p => { track(p, id).clips = []; }); more = null; paintNow(); toast(M.removed, 7000, true); },
    remove: (b, id) => { h.change('track', p => E.removeTrack(p, id)); more = null; ui.sel = h.vocals()[0].id; paintNow(); toast(M.removed, 7000, true); },
    early: (b, id) => nudge(id, -NUDGE_MS), late: (b, id) => nudge(id, NUDGE_MS),
    preset: b => { const id = target().id; before = false; h.change('preset', p => E.applyPreset(p, id, b.dataset.id)); h.sync(); paintNow(); },
    tool: b => { const id = target().id; h.change('tool', p => { track(p, id).bypassAll = false; E.toggleTool(p, id, b.dataset.id); }); paintNow(); },
    'rec-go': () => { ui.processing = q('#mOpen').checked; q('dialog').close(); record(); },
    'sheet-close': () => q('dialog').close(), 'sheet-vocal': () => { q('dialog').close(); bring(target().id); }, 'sheet-demo': () => { q('dialog').close(); runDemo(); }, copy: copyLink,
    download: () => { platform.files.save(ready.name, ready.bytes); q('#mSaved').textContent = M.saved; },
    share: async () => { try { await ready.share(); } catch (e) { if (e?.name !== 'AbortError') q('#mSaved').textContent = M.shareFail; } }
  };
  // 錄過的軌挪了多少，下一次錄音也照這個補，不用每次重調。
  function nudge(id, ms) {
    h.change('nudge', p => { const t = track(p, id); E.nudgeTrack(p, id, ms / 1000 * RATE); t.nudge = (t.nudge ?? 0) + ms; if (t.recorded) p.latencyMs = Math.max(0, Math.min(400, p.latencyMs - ms)); }, `nudge:${id}`);
    paintNow();
  }
  root.addEventListener('click', e => {
    const b = e.target.closest('[data-act]');
    if (e.target === q('dialog') && !e.target.dataset.locked) return e.target.close();
    if (!b || b.disabled || b.tagName === 'INPUT') return;
    const id = b.closest('[data-track]')?.dataset.track, act = b.dataset.act;
    if (act === 'seek') { if (ui.rec) return; const r = b.getBoundingClientRect(); return h.seek((e.clientX - r.left) / r.width * total()); }
    acts[act]?.(b, id);
  });
  root.addEventListener('input', e => {
    const i = e.target, act = i.dataset.act, id = i.closest('[data-track]')?.dataset.track;
    if (i.type !== 'range') return;
    hold = true; range(i);
    if (act === 'vol') { h.change('vol', p => { track(p, id).vol = Number(i.value); }, `vol:${id}`); i.parentElement.querySelector('output').textContent = db(Number(i.value)); h.sendParams(); }
    else if (act === 'pan') { h.change('pan', p => { track(p, id).pan = Number(i.value) / 50; }, `pan:${id}`); h.sendParams(); }
    else if (act === 'seekbar') q('.m-cur').textContent = clock(i.value / 1000 * total() / RATE);
  });
  root.addEventListener('change', e => {
    hold = false;
    if (e.target.id === 'mLang') return h.setLang(e.target.value);
    if (e.target.dataset.act === 'seekbar') h.seek(e.target.value / 1000 * total());
    dirty = true;
  });
  // 拉回原位放開時不會有 change，靠手指離開來解除。
  for (const ev of ['pointerup', 'pointercancel', 'touchend', 'touchcancel']) document.addEventListener(ev, () => setTimeout(() => { if (hold) { hold = false; dirty = true; } }, 60));
  q('dialog').addEventListener('cancel', e => { if (q('dialog').dataset.locked) e.preventDefault(); });
  // 切到別的 App 或鎖螢幕：iOS 會停掉聲卡和麥克風，先把錄到的收好，不要留下壞掉的狀態。
  document.addEventListener('visibilitychange', () => {
    if (!active) return;
    if (document.hidden) { if (ui.rec) stopRecord(); else if (ui.playing) h.stop(); }
    else if (wait && h.audioOn) platform.audio.start().catch(() => {});
  });
  platform.audio.onRecorder(m => { if (m.type === 'level') level = m.peak; });
  let width = innerWidth;
  addEventListener('resize', () => { if (active && innerWidth !== width) { width = innerWidth; filled() ? waves() : demoWave(); } });

  function speak() {
    M = MOBILE[h.lang];
    q('.m-lock span').textContent = M.lock; q('.m-lock').setAttribute('aria-label', h.S.local);
    q('.m-mode-lbl').textContent = h.S.modeToFull; q('.m-mode').setAttribute('aria-label', h.S.modeToFullTip);
    q('#mLang').innerHTML = h.langOptions(); q('#mLang').setAttribute('aria-label', h.S.langLabel);
    if (active) paintNow();
  }
  function setActive(on) {
    active = !!on;
    document.documentElement.classList.toggle('m-on', active);
    root.hidden = !active;
    if (!active) {
      clearDry();
      const d = q('dialog');
      if (d?.open && !d.dataset.locked) d.close();
      return;
    }
    cache.clear();
    dirty = true;
    speak();
    requestAnimationFrame(() => { if (active) { filled() ? waves() : demoWave(); tick(); } });
  }

  return {
    paint, tick, toast, mixTracks, micFail, micReady, clearDry, setActive, step, speak,
    get M() { return M; }, get before() { return before; }
  };
}
