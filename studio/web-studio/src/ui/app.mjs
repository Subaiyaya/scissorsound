// SPDX-License-Identifier: AGPL-3.0-only
// 錄音室畫面。所有聲卡、麥克風、檔案、儲存都透過 platform（見 PLATFORM.md），這裡不直接呼叫瀏覽器的那些 API。
import {STUDIO, fill} from './strings.mjs';
import {LANGS, LANG_ORDER} from '../../../web/app/lang.mjs';
import {TOOLS, ORDER} from '../../../web/app/tools.mjs';
import {emptyProject, track, projectFrames, newId, findClip, MAX_VOCALS} from '../core/project.mjs';
import * as E from '../core/edit.mjs';
import {Doc} from '../core/doc.mjs';
import {Engine, activeSlots, trackChannels, tail} from '../core/engine.mjs';
import {DraftStore, MemoryKV} from '../core/draft.mjs';
import {assemble, peaks, PEAK_HOP, snap, beatFrames} from '../core/timeline.mjs';
import {analyzeSource, hasActiveTune} from '../core/tune.mjs';
import {probe, detect, placeTake} from '../core/latency.mjs';
import {wav24Writer} from '../core/wav.mjs';
import {EqProbe} from '../core/probe.mjs';
import {createToolRack} from './toolrack.mjs';
import {createPitchEditor} from './pitcheditor.mjs';
import {GRAPHS} from './graphs.mjs';
import {createMobile, isPhone} from './mobile.mjs';

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
const fmtTime = s => `${String(Math.floor(s / 60)).padStart(2, '0')}:${(s % 60).toFixed(1).padStart(4, '0')}`;
const fmtDb = v => `${v >= 0 ? '+' : ''}${v.toFixed(1)} dB`;
const fmtPan = v => Math.round(v * 50) === 0 ? 'C' : v < 0 ? `L${Math.round(-v * 50)}` : `R${Math.round(v * 50)}`;
const MAX_FILE_FRAMES = 12 * 60 * 48000;

export async function startStudio(platform, {art, eqModule, demo, lang: wanted, onLang, savedMode = null, onMode = null}) {
  const langs = LANG_ORDER;
  let lang = langs.includes(wanted) ? wanted : 'en';
  let S = STUDIO[lang], L = LANGS[lang];
  const RATE = 48000;

  // 手機可於「手機簡化版」與「完整介面」之間免重載即時切換；桌機固定為完整介面不跳選擇窗。
  const phoneDevice = isPhone();
  let mode = phoneDevice ? (savedMode === 'full' || savedMode === 'simple' ? savedMode : null) : 'full';
  let mob = null, fullReady = false;
  const isSimple = () => mode === 'simple' && !!mob;
  const isFull = () => mode === 'full' && fullReady;
  const langOptions = () => langs.map(k => `<option value="${k}" lang="${k}"${k === lang ? ' selected' : ''}>${esc(LANGS[k].name)}</option>`).join('');
  const htmlLang = () => ({'zh-TW': 'zh-Hant-TW', 'zh-CN': 'zh-Hans-CN'})[lang] ?? lang;
  $('shell').hidden = true;

  const ui = {sel: null, clip: null, band: 6, more: false, zoom: 40, playing: false, rec: null, pos: 0, loop: false, busy: {}, storage: 'ok',
    meters: {tracks: {}, L: 0, R: 0, acted: 0}, processing: false, focus: null, curve: null, curveKey: '',
    rackMode: 'fx', tuneClip: null, tuneCompare: false};
  const sourcePeaks = new Map();
  const origCompare = new Map(); // 音軌編號 → 已送進混音器的原音對照 key（僅預覽，不進匯出）

  // 混音器那邊：聲卡還沒開（要等使用者按一下）就先留著，開了再一起送。
  const patches = new Map();
  let audioOn = false;
  // 成品交給混音器保管（owns）：聲卡開了就整塊搬過去、不留第二份；還沒開之前先放在這裡。
  // held：每軌混音器手上有哪些版本（和混音器同樣的保留規則），引擎靠它判斷復原能不能直接切換。
  const held = new Map(), current = new Map();
  const buffers = data => [...new Set(data.map(x => x.buffer))];
  let exportSerial = 0;
  const sink = {
    owns: true,
    has(id, key) { return !!held.get(id)?.some(v => v.key === key); },
    setAudio(id, data, {key, keep}) {
      patches.delete(id);
      const list = (held.get(id) ?? []).filter(v => v.key !== key);
      list.unshift({key, keep, data: audioOn ? null : data});
      held.set(id, list.slice(0, keep)); current.set(id, key);
      if (audioOn) platform.audio.toMixer({type: 'audio', id, key, keep, data}, buffers(data));
    },
    show(id, key) { patches.delete(id); current.set(id, key); if (audioOn) platform.audio.toMixer({type: 'show', id, key}); },
    setPatch(id, patch) { patches.set(id, patch); if (audioOn) platform.audio.toMixer({type: 'patch', id, patch}); },
    remove(id) { held.delete(id); current.delete(id); patches.delete(id); if (audioOn) platform.audio.toMixer({type: 'remove', id}); },
    // 聲卡第一次開：把手上的版本全部搬過去（舊的先、目前這版最後）。
    flush() {
      for (const [id, list] of held) {
        for (const v of [...list].reverse()) if (v.data) { platform.audio.toMixer({type: 'audio', id, key: v.key, keep: v.keep, data: v.data}, buffers(v.data)); v.data = null; }
        platform.audio.toMixer({type: 'show', id, key: current.get(id)});
      }
    },
    async exportMix({tracks, limiter, frames, chunk, progress, stale, onChunk}) {
      if (!await ensureAudio()) return null;
      const serial = ++exportSerial, L = onChunk ? null : new Float32Array(frames), R = onChunk ? null : new Float32Array(frames);
      let lim = null;
      for (let from = 0; from < frames; from += chunk) {
        const n = Math.min(chunk, frames - from);
        const m = await new Promise(resolve => {
          const off = platform.audio.onMixer(x => { if (x.type === 'export-chunk' && x.serial === serial && x.from === from) { off(); resolve(x); } });
          platform.audio.toMixer({type: 'export', serial, from, n, last: from + n >= frames, limiter, tracks: tracks.map(({id, vol, pan, mute, solo}) => ({id, vol, pan, mute, solo}))});
        });
        if (onChunk) onChunk(m.L, m.R, from); else { L.set(m.L, from); R.set(m.R, from); }
        lim = m.limiter;
        progress((from + n) / frames);
        if (stale()) return null;
      }
      return {L, R, limiter: lim};
    },
    // 測試用：從混音器拿目前這版的複本。
    fetch(id) { if (!audioOn) { const v = held.get(id)?.find(x => x.key === current.get(id)); return Promise.resolve(v?.data?.map(x => x.slice()) ?? null); } return new Promise(resolve => { const serial = ++exportSerial; const off = platform.audio.onMixer(x => { if (x.type === 'got' && x.serial === serial) { off(); resolve(x.data); } }); platform.audio.toMixer({type: 'get', id, serial}); }); }
  };
  const engine = new Engine({rate: RATE, renderer: platform.renderer, sink, parallel: platform.renderer.parallel ?? 2, onState: (id, st) => { ui.busy[id] = st; paintBusy(id); if (st.error) { console.warn(st.error); toast(S.renderFail, 9000); } }});

  // 草稿（手機的復原只留 12 步：每一步用到的錄音都要留在記憶體裡）
  let store, doc;
  try { store = new DraftStore(await platform.storage.open()); } catch { ui.storage = 'off'; store = new DraftStore(new MemoryKV()); }
  let loaded = await store.load(), notice = '';
  if (loaded.error === 'corrupt') notice = S.draftBroken;
  else if (loaded.error) { ui.storage = 'off'; }
  if (loaded.project) {
    for (const [id, a] of loaded.audio) { engine.addSource(id, a); sourcePeaks.set(id, peaks(a)); }
    doc = new Doc(loaded.project, {onChange: changed, limit: phoneDevice ? 30 : 200});
    notice = S.draftLoaded;
  } else {
    const blank = emptyProject('');
    if (phoneDevice) blank.metronome = false; // 手機播放時不放節拍器，錄音的預備拍還是有
    doc = new Doc(blank, {onChange: changed, limit: phoneDevice ? 30 : 200});
  }
  if (ui.storage === 'ok') platform.storage.persist();
  const P = () => doc.project;
  ui.sel = P().tracks.find(t => t.kind === 'vocal')?.id ?? 'backing';

  // 工具鏈與手動修音元件（完整介面首次開啟時才建，不影響簡化版啟動速度）
  const rackText = () => ({tools: L.tools, eqTypes: L.eqTypes, roots: L.roots, scales: L.scales, ui: S});
  let rack = null, pitchEditor = null, eqProbe = null;
  function ensureFullUi() {
    if (fullReady) return;
    fullReady = true;
    rack = createToolRack($('toolRack'), {defs: TOOLS, text: rackText(), art, graphs: GRAPHS, onAction: rackAction});
    pitchEditor = createPitchEditor($('pitchEditor'), {text: S, onAction: pitchAction});
    EqProbe.open(eqModule, RATE).then(p => { eqProbe = p; if (isFull()) paintRack(); });
  }
  function ensureMobileUi() {
    if (mob) return mob;
    mob = createMobile({platform, engine, ui, art, demo, sourcePeaks, get S() { return S; }, get L() { return L; }, get lang() { return lang; }, get audioOn() { return audioOn; }, project: P, doc: () => doc,
      langOptions, setLang, setMode, vocals, trackName, trackTag, busyText, change, importFiles, ensureAudio, sendParams, sync, play, stop, seek, record, stopRecording, renderWav, afterHistory});
    return mob;
  }

  // ===== 存檔與重剪排程 =====
  let saveTimer = 0, syncTimer = 0;
  function changed() {
    clearTimeout(syncTimer); syncTimer = setTimeout(sync, 120);
    clearTimeout(saveTimer); saveTimer = setTimeout(save, 700);
    paintUndo();
  }
  // 正在編輯的軌與播放頭附近（或循環的片段）：這段先算出來給你聽。
  function focus() {
    const lr = loopRange();
    const from = ui.loop && lr ? lr[0] : Math.max(0, Math.round(ui.pos - .5 * RATE));
    const to = ui.loop && lr ? Math.min(lr[1], lr[0] + 15 * RATE) : from + 6 * RATE;
    engine.setFocus({track: ui.sel, from, to});
  }
  function sync() {
    engine.dropUnused(doc.referenced());
    focus();
    engine.sync(P()).catch(e => toast(String(e?.message ?? e)));
    syncOrigCompare().catch(() => {});
    sendParams();
  }
  async function save() {
    if (ui.storage === 'off') return;
    try { await store.save(P(), id => engine.sources.get(id)); if (ui.storage !== 'ok') { ui.storage = 'ok'; paintStorage(); } }
    catch (e) { ui.storage = e.code === 'quota' ? 'full' : 'write'; paintStorage(); }
  }
  function change(label, fn, merge) {
    try { const ok = doc.change(label, fn, merge); return ok; } catch (e) { toast(String(e?.message ?? e)); return false; }
  }

  // ===== 文字與介面模式切換 =====
  function applyModeDlgLang() {
    const dlg = $('modeDlg');
    if (!dlg) return;
    dlg.querySelectorAll('[data-t]').forEach(el => { el.textContent = S[el.dataset.t]; });
  }
  function applyFullLang() {
    if (!fullReady) return;
    document.querySelectorAll('[data-t]').forEach(el => { el.textContent = S[el.dataset.t]; });
    document.querySelectorAll('[data-tip]').forEach(el => { el.title = S[el.dataset.tip]; el.setAttribute('aria-label', S[el.dataset.tip]); });
    $('langSel').innerHTML = langOptions(); $('langSel').setAttribute('aria-label', S.langLabel);
    rack = createToolRack($('toolRack'), {defs: TOOLS, text: rackText(), art, graphs: GRAPHS, onAction: rackAction});
    const prevNote = pitchEditor?.selected ?? null, prevTool = pitchEditor?.tool ?? 'select', prevSnap = pitchEditor?.snapPitch ?? true;
    pitchEditor = createPitchEditor($('pitchEditor'), {text: S, onAction: pitchAction});
    pitchEditor.tool = prevTool; pitchEditor.snapPitch = prevSnap; pitchEditor.selected = prevNote;
  }
  function applyLang() {
    S = STUDIO[lang]; L = LANGS[lang];
    document.documentElement.lang = htmlLang();
    document.title = S.title;
    applyModeDlgLang();
    if (isSimple()) return mob.speak();
    if (!isFull()) return;
    applyFullLang();
    paintAll();
  }
  const setLang = id => { lang = id; onLang?.(lang); applyLang(); };
  $('langSel').onchange = e => setLang(e.target.value);

  function setMode(next, {persist = true} = {}) {
    if (next !== 'simple' && next !== 'full') return;
    if (!phoneDevice && next === 'simple') return;
    if (mode === next && ((next === 'simple' && mob && !$('mapp').hidden) || (next === 'full' && fullReady && !$('shell').hidden))) return;
    if (isFull() && next === 'simple') {
      if (ui.tuneCompare) { ui.tuneCompare = false; syncOrigCompare().catch(() => {}); }
      for (const id of ['pickerDlg', 'exportDlg', 'latDlg']) { const d = $(id); if (d?.open) d.close(); }
    }
    if (isSimple() && next === 'full') mob.setActive(false);
    mode = next;
    if (persist) onMode?.(next);
    document.documentElement.classList.remove('mode-choosing');
    document.documentElement.classList.toggle('phone-full', phoneDevice && next === 'full');
    $('shell').hidden = next !== 'full';
    $('btnSwitchMode').hidden = !(phoneDevice && next === 'full');
    $('btnQuickTune').hidden = !(phoneDevice && next === 'full');
    if (next === 'simple') {
      ensureMobileUi();
      mob.setActive(true);
    } else {
      ensureFullUi();
      applyFullLang();
      paintAll();
      requestAnimationFrame(() => { if (isFull()) { drawWaves(); if (ui.rackMode === 'tune') pitchEditor?.draw(); else rack?.tick(live()); } });
    }
    sendParams();
  }
  $('btnSwitchMode').onclick = () => setMode('simple');
  $('btnQuickTune').onclick = () => { openPitchEditor(); if (phoneDevice) $('pitchEditor').scrollIntoView({block: 'nearest', behavior: 'smooth'}); };

  // ===== 音軌名稱 =====
  const vocals = () => P().tracks.filter(t => t.kind === 'vocal');
  const trackName = t => t.name || (t.kind === 'backing' ? S.backingName : fill(S.vocalName, vocals().indexOf(t) + 1));
  const trackTag = t => t.kind === 'backing' ? S.backing : vocals().indexOf(t) === 0 ? S.lead : S.harmony;
  const sel = () => track(P(), ui.sel) ?? P().tracks[0];

  // ===== 畫面 =====
  const lenFrames = () => Math.max(projectFrames(P()) + 10 * RATE, 60 * RATE);
  const px = f => f / RATE * ui.zoom, fr = x => x / ui.zoom * RATE;
  function paintAll() { if (isSimple()) return mob.paint(); if (!isFull()) return; paintTop(); paintHeaders(); paintLanes(); paintRuler(); paintRack(); paintUndo(); paintStorage(); paintTransport(); }
  function paintTop() {
    if (isSimple()) return mob.paint();
    if (!isFull()) return;
    const p = P();
    if (document.activeElement !== $('projName')) $('projName').value = p.name || S.untitled;
    $('trackCount').textContent = fill(S.tracks, p.tracks.length);
    $('timeTot').textContent = fmtTime(projectFrames(p) / RATE);
    if (document.activeElement !== $('bpmNum')) $('bpmNum').value = p.bpm;
    $('btnMetro').setAttribute('aria-pressed', p.metronome);
    $('btnSnap').setAttribute('aria-pressed', p.snap);
    $('latChip').textContent = fill(S.latency, Math.round(p.latencyMs));
    $('btnExport').disabled = !p.tracks.some(t => t.clips.length);
    $('btnQuickTune').disabled = !vocals().some(t => t.clips.length);
    const full = vocals().length >= MAX_VOCALS;
    $('btnAddVocal').disabled = $('btnAddTrackRow').disabled = full;
    $('btnAddTrackRow').textContent = full ? S.addVocalFull : S.addVocalRow;
    $('laneFooter').textContent = p.tracks.some(t => t.clips.length) ? S.footer2 : S.footer;
  }
  function paintUndo() { if (isSimple()) return mob.paint(); if (!isFull()) return; $('btnUndo').disabled = !doc.canUndo; $('btnRedo').disabled = !doc.canRedo; }
  function paintTransport() {
    if (isSimple()) return mob.paint();
    if (!isFull()) return;
    $('btnPlay').setAttribute('aria-pressed', ui.playing && !ui.rec);
    $('playTxt').textContent = ui.playing && !ui.rec ? S.pause : S.play;
    $('playIcon').setAttribute('d', ui.playing && !ui.rec ? 'M6 5h4v14H6zm8 0h4v14h-4z' : 'M7 5v14l12-7z');
    $('btnRec').setAttribute('aria-pressed', !!ui.rec);
    $('recTxt').textContent = ui.rec ? (ui.rec.counting ? S.recCountIn : S.stopRec) : S.rec;
    $('btnLoop').setAttribute('aria-pressed', ui.loop);
    if (ui.rackMode === 'tune') pitchEditor?.tick(ui.pos, ui.playing && !ui.rec);
  }
  function paintStorage() {
    if (isSimple()) return mob.paint();
    if (!isFull()) return;
    const msg = ui.storage === 'off' ? S.storageOff : ui.storage === 'full' ? S.storageFull : ui.storage === 'write' ? S.storageWrite : '';
    let bar = document.querySelector('.storage-bar');
    if (!msg) { bar?.remove(); return; }
    if (!bar) { bar = document.createElement('div'); bar.className = 'storage-bar'; bar.setAttribute('role', 'alert'); document.querySelector('.timeline-col').append(bar); }
    bar.textContent = msg;
  }
  let toastTimer = 0;
  function toast(msg, ms = 4200) {
    if (isSimple()) return mob.toast(msg, ms);
    if (!isFull()) return;
    const t = $('toast');
    t.textContent = msg; t.hidden = !msg;
    clearTimeout(toastTimer);
    if (msg) toastTimer = setTimeout(() => { t.hidden = true; }, ms);
  }

  function paintHeaders() {
    if (isSimple()) return mob.paint();
    if (!isFull()) return;
    const p = P();
    $('trackHeaders').innerHTML = p.tracks.map(t => {
      const n = t.chain.filter(s => s.on).length, isSel = t.id === ui.sel, name = esc(trackName(t));
      return `<div class="th-row${isSel ? ' selected' : ''}" data-track="${t.id}" style="--t-color:${t.color}">
        <div class="th-top"><div class="th-name-wrap"><span class="th-tag">${esc(trackTag(t))}</span><span class="th-name" title="${esc(S.rename)}">${name}</span></div>
          <span class="th-fx-badge" data-busy="${t.id}">${t.chain.length ? fill(S.tools, n) : S.noTools}</span>
          ${t.kind === 'vocal' ? `<button type="button" class="th-x" data-act="remove" title="${esc(S.removeTrack)}" aria-label="${esc(S.removeTrack)}">×</button>` : ''}</div>
        <div class="th-mid">
          <button type="button" class="trk-btn mute" data-act="mute" aria-pressed="${t.mute}" title="${esc(S.muteTip)}">${esc(S.mute)}</button>
          <button type="button" class="trk-btn solo" data-act="solo" aria-pressed="${t.solo}" title="${esc(S.soloTip)}">${esc(S.solo)}</button>
          ${t.kind === 'vocal' ? `<button type="button" class="trk-btn arm" data-act="arm" aria-pressed="${t.arm}" title="${esc(S.armTip)}">●</button>` : `<span class="trk-btn lock-ind" title="${esc(S.backingTip)}">${esc(S.backing.slice(0, 1))}</span>`}
          <div class="th-meter" aria-hidden="true"><i data-meter="${t.id}" style="--lvl:0%"></i></div>
        </div>
        <div class="th-bot">
          <input type="range" class="ss-range dark-range" data-act="vol" min="-36" max="6" step="0.5" value="${t.vol}" aria-label="${esc(fill(S.vol, trackName(t)))}">
          <span class="th-db">${fmtDb(t.vol)}</span>
          <input type="range" class="ss-range dark-range pan-range" data-act="pan" min="-50" max="50" step="1" value="${Math.round(t.pan * 50)}" aria-label="${esc(fill(S.pan, trackName(t)))}">
          <span class="th-pan-txt">${fmtPan(t.pan)}</span>
        </div></div>`;
    }).join('');
    $('trackHeaders').querySelectorAll('input[type=range]').forEach(syncRange);
    for (const t of p.tracks) paintBusy(t.id);
  }
  // 重剪狀態的文字：排隊中／預覽（只有播放頭附近是新的）／重剪中。聽到的不是最終版時一定看得到。
  const busyText = st => st?.queued ? S.queued : st?.preview ? fill(S.busyPreview, Math.round((st.progress ?? 0) * 100)) : fill(S.busy, Math.round((st?.progress ?? 0) * 100));
  function paintBusy(id) {
    if (isSimple()) return mob.paint();
    if (!isFull()) return;
    const el = document.querySelector(`[data-busy="${id}"]`), t = track(P(), id), st = ui.busy[id];
    if (el && t) {
      el.classList.toggle('busy', !!st?.busy);
      el.classList.toggle('preview', !!st?.preview);
      el.textContent = st?.busy ? busyText(st) : t.chain.length ? fill(S.tools, t.chain.filter(s => s.on).length) : S.noTools;
    }
    if (id === ui.sel) rack?.status({busy: !!st?.busy, progress: st?.progress, preview: !!st?.preview, text: st?.busy ? busyText(st) : ''});
    const chip = $('syncChip');
    if (chip) { const any = Object.values(ui.busy).some(s => s?.busy); chip.hidden = !any; chip.textContent = S.syncing; }
  }
  const syncRange = i => { i.style.setProperty('--attr-min', i.min || 0); i.style.setProperty('--attr-max', i.max || 100); i.style.setProperty('--control-value', i.value); };

  function paintRuler() {
    const total = lenFrames(), width = px(total), bar = beatFrames(P().bpm, RATE) * P().beatsPerBar;
    let step = 1;
    while (px(bar * step) < 64) step *= 2;
    const cells = [];
    for (let k = 0; k * bar < total; k += step) {
      const s = k * bar / RATE;
      cells.push(`<div class="r-cell" style="left:${px(k * bar)}px;width:${px(bar * step)}px"><span>${k + 1}</span><span style="opacity:.65">${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}</span></div>`);
    }
    $('rulerTicks').innerHTML = cells.join('');
    $('rulerTicks').style.width = `${width}px`;
    $('lanesInner').style.width = `${width}px`;
    $('lanesWrap').style.setProperty('--bar', `${px(bar)}px`);
    $('lanesWrap').style.setProperty('--beat', `${px(bar / P().beatsPerBar)}px`);
    scrollRuler();
  }
  const scrollRuler = () => { $('rulerTicks').style.transform = `translateX(${-$('lanesWrap').scrollLeft}px)`; };

  function paintLanes() {
    if (isSimple()) return mob.paint();
    if (!isFull()) return;
    const p = P(), anySolo = p.tracks.some(t => t.solo && !t.mute), empty = !p.tracks.some(t => t.clips.length);
    $('lanes').innerHTML = p.tracks.map(t => {
      const silent = t.mute || (anySolo && !t.solo);
      let inner = t.clips.map(c => `<div class="clip${c.id === ui.clip ? ' sel' : ''}" data-clip="${c.id}" style="left:${px(c.at)}px;width:${Math.max(2, px(c.length))}px;--c-bg:${t.color}">
          <div class="clip-hdr"><span>${esc(c.name || p.sources[c.source]?.name || '')}</span><span class="clip-hdr-r">${hasActiveTune(c.tune) ? '<span class="clip-tune-badge" aria-hidden="true">♪</span>' : ''}${t.kind === 'vocal' ? `<button type="button" class="clip-tune-btn${hasActiveTune(c.tune) ? ' edited' : ''}" data-act="tune-clip" data-clip-id="${c.id}" aria-label="${esc(S.tabTune)}">♪ ${esc(S.tuneClipBtn)}</button>` : ''}</span></div><canvas></canvas><i class="edge l"></i><i class="edge r"></i></div>`).join('');
      if (empty && t.kind === 'backing') inner = `<div class="drop-zone backing-drop"><div class="dz-copy"><div class="dz-ico"><svg viewBox="0 0 24 24"><path d="M12 3v10.55A4 4 0 1 0 14 17V7h4V3h-6z"/></svg></div><div><div class="dz-title">${esc(S.dropBacking)}</div><div class="dz-sub">${esc(S.dropBackingSub)}</div></div></div><div class="dz-acts"><button type="button" class="t-btn" data-act="pick-backing">${esc(S.pickBacking)}</button></div></div>`;
      else if (empty && t.id === vocals()[0]?.id) inner = `<div class="drop-zone vocal-drop"><div class="dz-copy"><div class="dz-ico red-ico"><svg viewBox="0 0 24 24"><path d="M12 2a3.5 3.5 0 0 0-3.5 3.5v6a3.5 3.5 0 0 0 7 0v-6A3.5 3.5 0 0 0 12 2zM5 11h2a5 5 0 0 0 10 0h2a7 7 0 0 1-6 6.93V21h3v2H8v-2h3v-3.07A7 7 0 0 1 5 11z"/></svg></div><div><div class="dz-title">${esc(S.dropVocal)}</div><div class="dz-sub">${esc(S.dropVocalSub)}</div></div></div><div class="dz-acts"><button type="button" class="t-btn rec-btn" data-act="rec"><span class="rec-dot"></span>${esc(S.startRec)}</button><button type="button" class="t-btn" data-act="pick-vocal">${esc(S.importVocal)}</button></div></div>`;
      return `<div class="lane${t.id === ui.sel ? ' selected' : ''}${silent ? ' muted' : ''}${empty ? ' empty-lane' : ''}" data-track="${t.id}">${inner}</div>`;
    }).join('');
    document.querySelectorAll('.th-row').forEach(r => r.classList.toggle('empty-hdr', empty));
    paintPlayhead();
    requestAnimationFrame(drawWaves);
  }
  // 只畫看得到的那一段，放大到很大也不會超過畫布上限。
  function drawWaves() {
    const wrap = $('lanesWrap'), left = wrap.scrollLeft, right = left + wrap.clientWidth;
    for (const el of document.querySelectorAll('.clip')) {
      const f = findClip(P(), el.dataset.clip);
      if (!f) continue;
      const cv = el.querySelector('canvas'), cl = px(f.clip.at), cw = px(f.clip.length);
      const a = Math.max(0, left - cl - 50), b = Math.min(cw, right - cl + 50);
      if (b <= a) { cv.style.display = 'none'; continue; }
      cv.style.display = ''; cv.style.position = 'absolute'; cv.style.left = `${a}px`; cv.style.top = '18px'; cv.style.width = `${b - a}px`;
      const h = el.clientHeight - 18, dpr = Math.min(2, devicePixelRatio || 1);
      cv.width = Math.round((b - a) * dpr); cv.height = Math.round(h * dpr); cv.style.height = `${h}px`;
      const g = cv.getContext('2d');
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.strokeStyle = 'rgba(25,24,21,.16)'; g.beginPath(); g.moveTo(0, h / 2); g.lineTo(b - a, h / 2); g.stroke();
      const pk = sourcePeaks.get(f.clip.source);
      if (!pk) continue;
      g.fillStyle = f.track.wave;
      const per = RATE / ui.zoom; // 每個像素幾個樣本
      for (let x = 0; x < b - a; ++x) {
        const s0 = f.clip.offset + (a + x) * per, s1 = s0 + per;
        let lo = 0, hi = 0;
        for (let k = Math.floor(s0 / PEAK_HOP); k <= Math.floor(s1 / PEAK_HOP) && k < pk.lo.length; ++k) { if (pk.lo[k] < lo) lo = pk.lo[k]; if (pk.hi[k] > hi) hi = pk.hi[k]; }
        const y0 = h / 2 - hi * h * .46, y1 = h / 2 - lo * h * .46;
        g.fillRect(x, y0, 1, Math.max(1, y1 - y0));
      }
    }
  }
  function paintPlayhead() {
    if (isSimple()) return mob.tick();
    if (!isFull()) return;
    $('playhead').style.left = `${px(ui.pos)}px`;
    $('timeCur').textContent = fmtTime(Math.max(0, ui.pos) / RATE);
    if (ui.rackMode === 'tune') pitchEditor?.tick(ui.pos, ui.playing && !ui.rec);
  }

  // ===== 手動修音與效果鏈切換 =====
  function activeTuneTarget() {
    const p = P();
    if (ui.tuneClip) {
      const f = findClip(p, ui.tuneClip);
      if (f && f.track.kind === 'vocal') return f;
    }
    if (ui.clip) {
      const f = findClip(p, ui.clip);
      if (f && f.track.kind === 'vocal') return f;
    }
    const t = sel();
    if (t.kind === 'vocal' && t.clips.length) return {track: t, clip: t.clips[0]};
    const anyV = vocals().find(v => v.clips.length);
    if (anyV) return {track: anyV, clip: anyV.clips[0]};
    return null;
  }
  function paintPitchEditor() {
    if (!isFull() || !pitchEditor) return;
    const target = activeTuneTarget();
    const t = target?.track ?? sel(), c = target?.clip ?? null;
    if (c) ui.tuneClip = c.id;
    const src = c ? engine.sources.get(c.source) : null;
    const analysis = src ? analyzeSource(src, RATE) : null;
    if (!c || !hasActiveTune(c.tune)) ui.tuneCompare = false;
    pitchEditor.render({
      clip: c, track: t, sourceName: c ? P().sources[c.source]?.name : '',
      analysis, rate: RATE, bpm: P().bpm, beatsPerBar: P().beatsPerBar,
      playPos: ui.pos, playing: ui.playing && !ui.rec, compare: ui.tuneCompare,
      canUndo: doc.canUndo, canRedo: doc.canRedo
    });
  }
  function openPitchEditor(clipId = null) {
    if (!isFull()) return;
    if (clipId) {
      const f = findClip(P(), clipId);
      if (!f || f.track.kind !== 'vocal') return;
      ui.sel = f.track.id; ui.clip = f.clip.id; ui.tuneClip = f.clip.id;
    } else {
      const target = activeTuneTarget();
      if (target) { ui.sel = target.track.id; ui.clip = target.clip.id; ui.tuneClip = target.clip.id; }
    }
    ui.rackMode = 'tune';
    focus();
    paintHeaders(); paintLanes(); paintRack();
  }
  function closePitchEditor() {
    if (!isFull()) return;
    ui.rackMode = 'fx';
    if (ui.tuneCompare) { ui.tuneCompare = false; syncOrigCompare().catch(() => {}); sendParams(); }
    paintRack();
  }
  async function syncOrigCompare() {
    if (!audioOn) return;
    const p = P(), target = isFull() && ui.tuneCompare ? activeTuneTarget() : null;
    const wantId = target && hasActiveTune(target.clip.tune) ? target.track.id : null;
    for (const id of [...origCompare.keys()]) {
      if (id !== wantId) { origCompare.delete(id); platform.audio.toMixer({type: 'remove', id: `${id}#orig`}); }
    }
    if (!wantId) return;
    const t = track(p, wantId);
    if (!t || !t.clips.length) return;
    const end = Math.max(0, ...t.clips.map(c => c.at + c.length));
    const frames = end ? end + tail(t, p.rate) : 0;
    const channels = trackChannels(t, p.sources);
    const slots = activeSlots(t);
    const key = JSON.stringify({clips: t.clips.map(({source, at, offset, length}) => [source, at, offset, length]), slots, channels, frames});
    if (origCompare.get(wantId) === key) return;
    const srcMap = Object.fromEntries(t.clips.map(c => [c.source, engine.sources.get(c.source)]));
    let data = assemble(t.clips, srcMap, p.sources, frames, channels, RATE, {skipTune: true});
    if (slots.length) {
      const r = await platform.renderer.render({track: `${wantId}#orig`, key, rate: RATE, audio: data, slots, input: key, keepAt: -1, preview: null, stale: () => !ui.tuneCompare, progress: () => {}});
      data = r.audio;
    }
    if (!ui.tuneCompare) return;
    origCompare.set(wantId, key);
    platform.audio.toMixer({type: 'audio', id: `${wantId}#orig`, data}, data.map(x => x.buffer));
    sendParams();
  }
  async function pitchAction(a) {
    const target = activeTuneTarget();
    if (a.type === 'undo') { $('btnUndo').click(); return; }
    if (a.type === 'redo') { $('btnRedo').click(); return; }
    if (a.type === 'seek') { seek(a.frame); return; }
    if (a.type === 'play') {
      if (ui.rec) return stopRecording();
      if (ui.playing) return stop();
      if (target) {
        const {at, length} = target.clip;
        if (ui.pos < at || ui.pos >= at + length - RATE / 20) ui.pos = at;
      }
      await play(ui.pos);
      return;
    }
    if (a.type === 'compare') {
      ui.tuneCompare = !ui.tuneCompare;
      if (ui.tuneCompare) { if (await ensureAudio()) await syncOrigCompare(); }
      else { await syncOrigCompare(); }
      sendParams();
      paintPitchEditor();
      return;
    }
    if (!target) return;
    const {clip} = target, src = engine.sources.get(clip.source);
    if (!src) return;
    const analysis = analyzeSource(src, RATE);
    if (a.type === 'commit') { paintLanes(); paintPitchEditor(); return; }
    if (a.type === 'pitch') change('tune', p => E.tuneSetPitch(p, clip.id, a.noteId, a.shift, analysis.notes), a.merge);
    else if (a.type === 'move') change('tune', p => E.tuneMoveNote(p, clip.id, a.noteId, a.start, analysis.notes), a.merge);
    else if (a.type === 'resize') change('tune', p => E.tuneResizeNote(p, clip.id, a.noteId, a.side, a.edge, analysis.notes), a.merge);
    else if (a.type === 'split') change('tune', p => E.tuneSplitNote(p, clip.id, a.noteId, a.frame, analysis.notes, analysis.track));
    else if (a.type === 'merge') change('tune', p => E.tuneMergeNotes(p, clip.id, a.a, a.b, analysis.notes, analysis.track));
    else if (a.type === 'resetNote') change('tune', p => E.tuneResetNote(p, clip.id, a.noteId));
    else if (a.type === 'resetAll') { ui.tuneCompare = false; change('tune', p => E.tuneResetClip(p, clip.id)); sendParams(); }
    if (!a.merge) paintLanes();
    paintPitchEditor();
  }
  $('tabFx').onclick = () => closePitchEditor();
  $('tabTune').onclick = () => { openPitchEditor(); if (phoneDevice) $('pitchEditor').scrollIntoView({block: 'nearest', behavior: 'smooth'}); };

  // ===== 效果鏈 =====
  function paintRack() {
    if (isSimple()) return mob.paint();
    if (!isFull()) return;
    const t = sel();
    $('rackTrackPill').textContent = trackName(t);
    $('rackTrackPill').style.setProperty('--t-color', t.color);
    $('btnBypassAll').setAttribute('aria-pressed', t.bypassAll);
    $('btnBypassAll').textContent = t.bypassAll ? S.bypassedAll : S.bypassAll;
    // 第一次來、什麼都還沒有：照 mock 的空白狀態，列出九款工具。
    const blank = !P().tracks.some(x => x.clips.length) && !t.chain.length;
    const tuning = !blank && ui.rackMode === 'tune';
    if (blank && ui.rackMode === 'tune') ui.rackMode = 'fx';
    $('rackTabs').hidden = blank;
    $('tabFx').setAttribute('aria-selected', !tuning);
    $('tabTune').setAttribute('aria-selected', tuning);
    $('tabTune').disabled = t.kind !== 'vocal' && !P().tracks.some(x => x.kind === 'vocal' && x.clips.length);
    $('emptyBox').hidden = !blank;
    $('toolRack').hidden = blank || tuning;
    $('pitchEditor').hidden = !tuning;
    $('btnBypassAll').hidden = blank || tuning;
    $('presetsBar').hidden = tuning;
    $('rackLabel').hidden = tuning;
    $('rackLabel').textContent = blank ? S.rackEmpty : S.rackLabel;
    if (tuning) { paintPitchEditor(); return; }
    if (blank) $('emptyBox').innerHTML = ORDER.map(id => `<div class="et-card"><img src="${art[id]}" alt=""><div><b>${esc(L.tools[id].nick)}</b><small>${esc(TOOLS[id].name)}</small><p>${esc(L.tools[id].role)}</p></div></div>`).join('');
    $('presetsBar').innerHTML = `<span class="presets-lbl">${esc(S.presets)}</span>` + Object.keys(L.scenes).map(id => `<button type="button" class="preset-chip" data-preset="${id}" aria-pressed="${t.preset === id}" title="${esc(L.scenes[id][1])}">${esc(L.scenes[id][0])}</button>`).join('');
    const open = t.chain.find(s => s.id === t.open) ? t.open : t.chain[0]?.id ?? null;
    const eq = t.chain.find(s => s.id === 'eq');
    if (open === 'eq' && eq && eqProbe) {
      const key = JSON.stringify(eq.values);
      if (key !== ui.curveKey) { ui.curve = eqProbe.measure(eq.values); ui.curveKey = key; }
    }
    const st = ui.busy[t.id];
    rack.render({chain: t.chain, open, bypassAll: t.bypassAll, band: ui.band, more: ui.more, busy: !!st?.busy, progress: st?.progress, preview: !!st?.preview, busyText: st?.busy ? busyText(st) : null, curve: open === 'eq' ? ui.curve : null, focus: ui.focus});
    ui.focus = null;
    rack.tick(live());
  }
  // 圖上的真資料：這軌最近一次處理時，每 512 個樣本記下的錶頭。
  function live() {
    const r = engine.result(ui.sel);
    return {frame: ui.pos, rate: RATE, series: (toolId, k) => {
      const m = r?.meters?.[toolId];
      if (!m) return null;
      const blocks = m.data.length / m.count;
      return f => { const b = Math.floor((f + m.offset) / m.hop); return b < 0 || b >= blocks ? null : m.data[b * m.count + k]; };
    }};
  }
  function rackAction(a) {
    const id = ui.sel, t = sel();
    if (a.type === 'open') { doc.quiet(p => { track(p, id).open = a.id; }); ui.more = false; paintRack(); return; }
    if (a.type === 'band') { ui.band = a.band; paintRack(); return; }
    if (a.type === 'more') { ui.more = !ui.more; paintRack(); return; }
    if (a.type === 'add') return openPicker();
    if (a.type === 'commit') return;
    if (a.type === 'toggle') change('tool', p => E.toggleTool(p, id, a.id));
    else if (a.type === 'move') { ui.focus = a.focus; change('tool', p => E.moveTool(p, id, a.from, a.to)); }
    else if (a.type === 'reset') change('tool', p => E.resetTool(p, id, a.id));
    else if (a.type === 'remove') change('tool', p => E.removeTool(p, id, a.id));
    else if (a.type === 'params') {
      change('param', p => { for (const [k, v] of Object.entries(a.values)) E.setParam(p, id, a.id, k, v); }, a.merge);
      // 拖拉中不重畫整個面板（會打斷拖拉），只更新圖與數字。
      const eq = track(P(), id).chain.find(s => s.id === 'eq');
      if (a.id === 'eq' && eqProbe) { ui.curve = eqProbe.measure(eq.values); ui.curveKey = JSON.stringify(eq.values); }
      const v = {...rack.view, chain: track(P(), id).chain, curve: a.id === 'eq' ? ui.curve : rack.view.curve};
      if (a.merge) rack.update(v); else paintRack();
      paintBusy(id);
      return;
    }
    paintHeaders(); paintRack();
    void t;
  }
  $('presetsBar').addEventListener('click', e => {
    const b = e.target.closest('[data-preset]');
    if (!b) return;
    change('preset', p => E.applyPreset(p, ui.sel, b.dataset.preset));
    paintHeaders(); paintRack();
  });
  $('btnBypassAll').onclick = () => { change('bypass', p => { const t = track(p, ui.sel); t.bypassAll = !t.bypassAll; }); paintRack(); };
  function openPicker() {
    const t = sel(), have = new Set(t.chain.map(s => s.id)), avail = ORDER.filter(id => !have.has(id));
    $('pickerGrid').innerHTML = avail.length ? avail.map(id => `<button type="button" class="pick-tool-btn" data-add="${id}"><img src="${art[id]}" alt=""><span>${esc(L.tools[id].nick)}<small>${esc(TOOLS[id].name)}</small></span></button>`).join('') : `<p class="picker-all">${esc(S.pickerAll)}</p>`;
    $('pickerDlg').showModal();
  }
  $('pickerGrid').onclick = e => {
    const b = e.target.closest('[data-add]');
    if (!b) return;
    change('tool', p => E.addTool(p, ui.sel, b.dataset.add));
    $('pickerDlg').close(); paintHeaders(); paintRack();
  };
  $('pickerClose').onclick = () => $('pickerDlg').close();

  // ===== 音軌標頭 =====
  $('trackHeaders').addEventListener('click', e => {
    const row = e.target.closest('.th-row');
    if (!row) return;
    const id = row.dataset.track, b = e.target.closest('[data-act]');
    if (b?.tagName === 'BUTTON') {
      const act = b.dataset.act;
      if (act === 'remove') { change('track', p => E.removeTrack(p, id)); if (ui.sel === id) ui.sel = P().tracks[0].id; paintAll(); return; }
      if (act === 'arm') change('arm', p => { for (const t of p.tracks) t.arm = t.id === id ? !t.arm : false; });
      else change(act, p => { const t = track(p, id); t[act] = !t[act]; });
      paintHeaders(); paintLanes(); sendParams(); return;
    }
    if (e.target.tagName === 'INPUT') return;
    if (ui.sel !== id) {
      ui.sel = id; ui.more = false;
      const nt = track(P(), id);
      if (ui.rackMode === 'tune') {
        if (nt.kind === 'vocal') ui.tuneClip = nt.clips[0]?.id ?? null;
        else { ui.rackMode = 'fx'; if (ui.tuneCompare) { ui.tuneCompare = false; sendParams(); } }
      }
      focus(); paintHeaders(); paintLanes(); paintRack();
    }
  });
  $('trackHeaders').addEventListener('dblclick', e => {
    const n = e.target.closest('.th-name');
    if (!n) return;
    const id = n.closest('.th-row').dataset.track, input = Object.assign(document.createElement('input'), {value: trackName(track(P(), id)), className: 'th-rename', maxLength: 24});
    n.replaceWith(input); input.focus(); input.select();
    const done = ok => { if (ok && input.value.trim()) change('name', p => { track(p, id).name = input.value.trim(); }); paintHeaders(); paintRack(); };
    input.onkeydown = k => { if (k.key === 'Enter') input.blur(); if (k.key === 'Escape') { input.onblur = null; done(false); } };
    input.onblur = () => done(true);
  });
  $('trackHeaders').addEventListener('input', e => {
    const i = e.target;
    if (i.tagName !== 'INPUT' || !i.dataset.act) return;
    syncRange(i);
    const row = i.closest('.th-row'), id = row.dataset.track;
    if (i.dataset.act === 'vol') { change('vol', p => { track(p, id).vol = Number(i.value); }, 'vol:' + id); row.querySelector('.th-db').textContent = fmtDb(Number(i.value)); }
    else { change('pan', p => { track(p, id).pan = Number(i.value) / 50; }, 'pan:' + id); row.querySelector('.th-pan-txt').textContent = fmtPan(Number(i.value) / 50); }
    sendParams();
  });
  function desktopMixTracks(p) {
    return p.tracks.flatMap(({id, vol, pan, mute, solo}) => {
      const raw = ui.tuneCompare && origCompare.has(id);
      return [{id, vol, pan, mute: mute || raw, solo}, ...(origCompare.has(id) ? [{id: `${id}#orig`, vol, pan, mute: mute || !raw, solo}] : [])];
    });
  }
  function sendParams() {
    if (!audioOn) return;
    const p = P();
    platform.audio.toMixer({type: 'params', tracks: isSimple() ? mob.mixTracks(p) : desktopMixTracks(p), limiter: p.limiter,
      metro: {on: p.metronome || !!ui.rec, bpm: p.bpm, perBar: p.beatsPerBar, level: .25}});
  }

  // ===== 聲卡 =====
  let opening = null;
  async function ensureAudio() {
    if (audioOn) { await platform.audio.start(); return true; }
    // 連點兩下時共用同一次開啟，免得第二下在處理器還沒載完前就往下走。
    try { await (opening ??= platform.audio.start()); } catch (e) { opening = null; toast(isSimple() && e?.code ? mob.M.old : e?.code === 'old' ? S.oldBrowser : e?.code === 'rate' ? S.rateFail : String(e?.message ?? e), 9000); return false; }
    if (audioOn) return true;
    audioOn = true;
    sink.flush();
    for (const [id, patch] of patches) platform.audio.toMixer({type: 'patch', id, patch});
    sendParams();
    return true;
  }
  platform.audio.onMixer(m => {
    if (m.type === 'meter') {
      if (m.pos !== null && ui.playing) { ui.pos = m.pos; }
      ui.meters = m;
      paintMeters();
    } else if (m.type === 'started') { if (ui.rec && m.id === 'rec') ui.rec.ctx0 = m.ctx0; if (ui.calib && m.id === 'probe') ui.calib.ctx0 = m.ctx0; }
    else if (m.type === 'ended') { if (ui.rec) stopRecording(); else { ui.playing = false; paintTransport(); if (ui.loop && loopRange()) play(loopRange()[0]); } }
    else if (m.type === 'probe-start' && ui.calib) ui.calib.ctx0 = m.ctx0;
    else if (m.type === 'probe-end' && ui.calib) setTimeout(() => ui.calib?.finish(), 700);
  });
  function paintMeters() {
    if (!isFull()) return;
    const m = ui.meters, w = v => `${Math.max(0, Math.min(100, (20 * Math.log10(Math.max(v, 1e-6)) + 60) / 60 * 100))}%`;
    $('mBarL').style.width = w(m.L ?? 0); $('mBarR').style.width = w(m.R ?? 0);
    const pk = Math.max(m.L ?? 0, m.R ?? 0);
    $('masterDb').textContent = pk > 1e-6 ? `${(20 * Math.log10(pk)).toFixed(1)} dB` : '-- dB';
    for (const el of document.querySelectorAll('[data-meter]')) el.style.setProperty('--lvl', w(m.tracks?.[el.dataset.meter] ?? 0));
    const lim = $('limChip'), acted = (m.acted ?? 0) > (ui.limBase ?? 0);
    lim.hidden = !acted; lim.textContent = S.limiterLive;
    if (acted) ui.limBase = m.acted;
  }

  // ===== 播放 =====
  const loopRange = () => { const f = ui.clip && findClip(P(), ui.clip); return f ? [f.clip.at, f.clip.at + f.clip.length] : null; };
  async function play(from = ui.pos) {
    if (!await ensureAudio()) return;
    const end = engine.exportFrames(P());
    ui.pos = Math.max(0, Math.min(from, end));
    const stop = ui.loop && loopRange() ? loopRange()[1] : end;
    platform.audio.toMixer({type: 'play', start: ui.pos, end: stop, id: 'play', metroFrom: P().metronome ? -Infinity : Infinity});
    ui.playing = true; ui.limBase = ui.meters.acted ?? 0; paintTransport();
  }
  function stop() { platform.audio.toMixer({type: 'stop'}); ui.playing = false; paintTransport(); paintPlayhead(); paintMeters(); }
  $('btnPlay').onclick = () => { if (ui.rec) return stopRecording(); ui.playing ? stop() : play(); };
  $('btnRewind').onclick = () => { const was = ui.playing && !ui.rec; if (was) stop(); ui.pos = 0; paintPlayhead(); $('lanesWrap').scrollLeft = 0; rack.tick(live()); if (was) play(0); };
  $('btnLoop').onclick = () => { ui.loop = !ui.loop; paintTransport(); };
  $('btnMetro').onclick = () => { change('metro', p => { p.metronome = !p.metronome; }); paintTop(); sendParams(); };
  $('bpmNum').onchange = e => { const v = Math.round(Number(e.target.value)); if (v >= 30 && v <= 300) change('bpm', p => { p.bpm = v; }); paintTop(); paintRuler(); sendParams(); };
  $('projName').onchange = e => change('name', p => { p.name = e.target.value.trim(); });
  function seek(f) { const was = ui.playing && !ui.rec; if (was) stop(); ui.pos = Math.max(0, Math.round(f)); paintPlayhead(); rack?.tick(live()); if (was) play(ui.pos); }
  $('ruler').onclick = e => { const r = $('ruler').getBoundingClientRect(); seek(fr(e.clientX - r.left + $('lanesWrap').scrollLeft)); };

  // ===== 錄音 =====
  function armed() { const v = vocals(); return v.find(t => t.arm) ?? (sel().kind === 'vocal' ? sel() : null); }
  async function record() {
    const t = armed();
    if (!t) return toast(S.noVocalArmed);
    if (ui.playing) stop();
    if (!await ensureAudio()) return;
    if (phoneDevice) platform.audio.keepAwake(true);
    toast(S.micAsk, 2500);
    try { await platform.audio.openMic({processing: ui.processing}); } catch (e) { if (phoneDevice) platform.audio.keepAwake(false); return isSimple() ? mob.micFail(e.code) : toast(S[e.code] ?? S.nomic, 7000); }
    toast('');
    if (isSimple()) mob.micReady();
    else if (phoneDevice) { const g = platform.audio.guessMs(); if (!P().latencyMs && g > 0) doc.quiet(p => { p.latencyMs = Math.min(300, g); }); }
    const p = P(), countIn = Math.round(p.countIn * p.beatsPerBar * beatFrames(p.bpm, RATE)), from = ui.pos;
    const rec = ui.rec = {track: t.id, from, start: from - countIn, ctx0: null, chunks: [], counting: countIn > 0};
    rec.off = platform.audio.onRecorder(m => { if (m.type === 'chunk') rec.chunks.push(m); else if (m.type === 'stopped') rec.done?.(); });
    sendParams();
    platform.audio.toRecorder({type: 'start'});
    platform.audio.toMixer({type: 'play', start: rec.start, id: 'rec', metroFrom: -Infinity, metroTo: p.metronome ? Infinity : from});
    ui.playing = true; paintTransport();
    if (countIn) setTimeout(() => { if (ui.rec === rec) { rec.counting = false; paintTransport(); } }, countIn / RATE * 1000);
  }
  async function stopRecording() {
    const rec = ui.rec;
    if (!rec || rec.stopping) return;
    rec.stopping = true;
    platform.audio.toMixer({type: 'stop'});
    await new Promise(r => { rec.done = r; platform.audio.toRecorder({type: 'stop'}); setTimeout(r, 1500); });
    rec.off();
    if (phoneDevice) { platform.audio.closeMic(); platform.audio.keepAwake(false); }
    ui.rec = null; ui.playing = false;
    sendParams(); paintTransport();
    const total = rec.chunks.reduce((n, c) => n + c.data.length, 0);
    if (!total || rec.ctx0 === null) return;
    const data = new Float32Array(total);
    let o = 0;
    for (const c of rec.chunks) { data.set(c.data, o); o += c.data.length; }
    const take = placeTake({start: rec.start, ctx0: rec.ctx0, first: rec.chunks[0].first, latency: Math.round(P().latencyMs * RATE / 1000), from: rec.from, frames: total});
    if (!take) return;
    const id = newId('s'), n = P().tracks.reduce((k, t) => k + t.clips.length, 0) + 1, name = fill(S.clipName, n);
    engine.addSource(id, [data]); sourcePeaks.set(id, peaks([data]));
    change('rec', p => { E.addSource(p, id, {frames: total, channels: 1, name}); E.overwrite(p, rec.track, {id: newId('c'), source: id, name, ...take}); if (phoneDevice) { track(p, rec.track).nudge = 0; track(p, rec.track).recorded = true; } });
    ui.pos = isSimple() ? take.at : take.at + take.length; ui.sel = rec.track; // 手機簡化版：回到這一段開頭，按播放就聽得到剛唱的
    paintAll();
    return take;
  }
  $('btnRec').onclick = () => ui.rec ? stopRecording() : record();

  // ===== 延遲補償 =====
  $('latChip').onclick = () => { paintLat(); $('latDlg').showModal(); };
  $('latClose').onclick = () => $('latDlg').close();
  function paintLat() {
    const p = P();
    $('latRange').value = Math.round(p.latencyMs); syncRange($('latRange'));
    $('latVal').textContent = `${Math.round(p.latencyMs)} ms`;
    $('countRange').value = p.countIn; syncRange($('countRange'));
    $('countVal').textContent = p.countIn;
    $('procOn').checked = ui.processing;
    $('latGuess').textContent = audioOn ? fill(S.latGuess, platform.audio.guessMs()) : '';
  }
  $('latRange').oninput = e => { change('lat', p => { p.latencyMs = Number(e.target.value); }, 'lat'); paintLat(); paintTop(); };
  $('countRange').oninput = e => { change('count', p => { p.countIn = Number(e.target.value); }, 'count'); paintLat(); };
  $('procOn').onchange = e => { ui.processing = e.target.checked; };
  $('latMeasure').onclick = async () => {
    if (ui.rec || ui.calib) return;
    if (ui.playing) stop();
    if (!await ensureAudio()) return;
    try { await platform.audio.openMic({processing: false}); } catch (e) { $('latResult').textContent = S[e.code] ?? S.nomic; return; }
    $('latResult').textContent = S.latMeasuring; $('latMeasure').disabled = true;
    const signal = probe(RATE), chunks = [];
    const off = platform.audio.onRecorder(m => { if (m.type === 'chunk') chunks.push(m); else if (m.type === 'stopped') ui.calib?.got(); });
    ui.calib = {ctx0: null};
    await new Promise(resolve => {
      ui.calib.finish = () => platform.audio.toRecorder({type: 'stop'});
      ui.calib.got = resolve;
      setTimeout(resolve, 8000);
      platform.audio.toRecorder({type: 'start'});
      setTimeout(() => platform.audio.toMixer({type: 'probe', data: signal}), 150);
    });
    off();
    const calib = ui.calib;
    ui.calib = null; $('latMeasure').disabled = false;
    const total = chunks.reduce((n, c) => n + c.data.length, 0);
    if (!total || calib.ctx0 === null) { $('latResult').textContent = S.latFail; return; }
    const all = new Float32Array(total);
    let o = 0;
    for (const c of chunks) { all.set(c.data, o); o += c.data.length; }
    const skip = calib.ctx0 - chunks[0].first;
    if (skip < 0 || skip >= total) { $('latResult').textContent = S.latFail; return; }
    const r = detect(signal, all.subarray(skip), RATE);
    if (!(r.confidence > 3)) { $('latResult').textContent = S.latFail; return; }
    change('lat', p => { p.latencyMs = Math.round(r.ms * 10) / 10; });
    $('latResult').textContent = fill(S.latDone, r.ms.toFixed(1), r.confidence.toFixed(1));
    paintLat(); paintTop();
  };

  // ===== 匯入 =====
  async function importFiles(files, target, at = 0) {
    for (const file of files) {
      toast(fill(S.reading, file.name), 60000);
      let ch;
      try { ch = await platform.files.decode(file); } catch { toast(fill(S.badFile, file.name), 7000); continue; }
      if (!ch.length || !ch[0].length) { toast(fill(S.badFile, file.name), 7000); continue; }
      if (ch[0].length > MAX_FILE_FRAMES) { toast(fill(S.tooLong, file.name), 7000); continue; }
      const id = newId('s'), name = file.name.replace(/\.[^.]+$/, '');
      engine.addSource(id, ch); sourcePeaks.set(id, peaks(ch));
      let tid = target;
      change('import', p => {
        E.addSource(p, id, {frames: ch[0].length, channels: ch.length, name});
        if (tid === 'backing') { track(p, 'backing').clips = []; E.addClip(p, 'backing', id, 0, name); return; }
        let t = track(p, tid);
        if (!t || t.kind !== 'vocal') { t = p.tracks.find(x => x.kind === 'vocal' && !x.clips.length) ?? E.addVocal(p); if (!t) return false; }
        tid = t.id;
        const c = E.addClip(p, t.id, id, at, name);
        track(p, t.id).clips.pop(); E.overwrite(p, t.id, c);
      });
      if (tid !== 'backing') ui.sel = tid;
      toast('');
      paintAll();
    }
  }
  $('btnImportBacking').onclick = async () => importFiles(await platform.files.pick(), 'backing');
  $('btnAddVocal').onclick = $('btnAddTrackRow').onclick = () => { let id; change('track', p => { const t = E.addVocal(p); if (!t) return false; id = t.id; }); if (id) ui.sel = id; paintAll(); };
  const wrapEl = $('lanesWrap');
  wrapEl.addEventListener('dragover', e => { e.preventDefault(); });
  wrapEl.addEventListener('drop', e => {
    e.preventDefault();
    const files = [...(e.dataTransfer?.files ?? [])];
    if (!files.length) return;
    const lane = e.target.closest('.lane'), r = $('lanesInner').getBoundingClientRect();
    const p = P(), at = snap(fr(e.clientX - r.left), p.bpm, RATE, p.snap);
    const target = lane?.dataset.track ?? (p.tracks.find(t => t.kind === 'backing').clips.length ? sel().id : 'backing');
    importFiles(files, target, target === 'backing' ? 0 : at);
  });

  // ===== 時間軸：選取、拖拉移動、修邊、剪開、刪除 =====
  let drag = null;
  $('lanes').addEventListener('click', async e => {
    const btn = e.target.closest('[data-act]');
    const act = btn?.dataset.act;
    if (act === 'pick-backing') return importFiles(await platform.files.pick(), 'backing');
    if (act === 'pick-vocal') return importFiles(await platform.files.pick(), vocals()[0]?.id, 0);
    if (act === 'rec') return record();
    if (act === 'tune-clip') {
      openPitchEditor(btn.dataset.clipId);
      if (phoneDevice) $('pitchEditor').scrollIntoView({block: 'nearest', behavior: 'smooth'});
    }
  });
  $('lanes').addEventListener('dblclick', e => {
    const clipEl = e.target.closest('.clip');
    if (!clipEl) return;
    const f = findClip(P(), clipEl.dataset.clip);
    if (f && f.track.kind === 'vocal') openPitchEditor(f.clip.id);
  });
  $('lanes').addEventListener('pointerdown', e => {
    if (e.button !== 0 || e.target.closest('button')) return;
    const lane = e.target.closest('.lane');
    if (!lane) return;
    const clipEl = e.target.closest('.clip'), r = $('lanesInner').getBoundingClientRect(), x = e.clientX - r.left;
    if (ui.sel !== lane.dataset.track) { ui.sel = lane.dataset.track; ui.more = false; focus(); paintHeaders(); paintRack(); document.querySelectorAll('.lane').forEach(l => l.classList.toggle('selected', l === lane)); }
    if (!clipEl) { ui.clip = null; document.querySelectorAll('.clip.sel').forEach(c => c.classList.remove('sel')); seek(fr(x)); return; }
    const f = findClip(P(), clipEl.dataset.clip), cr = clipEl.getBoundingClientRect();
    ui.clip = f.clip.id;
    document.querySelectorAll('.clip').forEach(c => c.classList.toggle('sel', c === clipEl));
    if (f.track.kind === 'vocal' && ui.rackMode === 'tune') { ui.tuneClip = f.clip.id; paintPitchEditor(); }
    const mode = e.clientX - cr.left < 8 ? 'start' : cr.right - e.clientX < 8 ? 'end' : 'move';
    drag = {el: clipEl, id: f.clip.id, mode, x0: x, clip: {...f.clip}, track: f.track.id, kind: f.track.kind, moved: false, pointer: e.pointerId};
    clipEl.setPointerCapture(e.pointerId);
  });
  $('lanes').addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.pointer) return;
    const r = $('lanesInner').getBoundingClientRect(), dx = fr(e.clientX - r.left - drag.x0), p = P(), c = drag.clip;
    if (!drag.moved && Math.abs(e.clientX - r.left - drag.x0) < 3) return;
    drag.moved = true;
    if (drag.mode === 'move') {
      drag.at = snap(c.at + dx, p.bpm, RATE, p.snap);
      drag.el.style.left = `${px(drag.at)}px`;
      const over = document.elementsFromPoint(e.clientX, e.clientY).find(el => el.classList?.contains('lane'));
      const to = over && track(p, over.dataset.track);
      drag.to = to && to.kind === drag.kind ? to.id : drag.track;
      const home = document.querySelector(`.lane[data-track="${drag.track}"]`), dest = document.querySelector(`.lane[data-track="${drag.to}"]`);
      drag.el.style.transform = `translateY(${dest.offsetTop - home.offsetTop}px)`;
    } else {
      const edge = snap((drag.mode === 'start' ? c.at : c.at + c.length) + dx, p.bpm, RATE, p.snap);
      const q = structuredClone(p);
      E.trimClip(q, c.id, drag.mode, edge);
      const n = findClip(q, c.id).clip;
      drag.trim = edge;
      drag.el.style.left = `${px(n.at)}px`; drag.el.style.width = `${Math.max(2, px(n.length))}px`;
    }
  });
  const endDrag = () => {
    if (!drag) return;
    const d = drag;
    drag = null;
    if (!d.moved) return;
    if (d.mode === 'move') change('move', p => { E.moveClip(p, d.id, d.at ?? d.clip.at, d.to); });
    else change('trim', p => { E.trimClip(p, d.id, d.mode, d.trim); });
    paintLanes(); paintTop(); if (ui.rackMode === 'tune') paintPitchEditor();
  };
  $('lanes').addEventListener('pointerup', endDrag);
  $('lanes').addEventListener('pointercancel', endDrag);
  function split() {
    const p = P(), f = ui.clip && findClip(p, ui.clip);
    const targets = f && ui.pos > f.clip.at && ui.pos < f.clip.at + f.clip.length ? [f.clip] : sel().clips.filter(c => ui.pos > c.at && ui.pos < c.at + c.length);
    if (!targets.length) return;
    change('split', q => { for (const c of targets) E.splitClip(q, c.id, ui.pos); });
    paintLanes();
  }
  function del() { if (!ui.clip) return; const id = ui.clip; ui.clip = null; change('delete', p => E.deleteClip(p, id)); paintLanes(); paintTop(); }
  $('btnCut').onclick = split;
  $('btnUndo').onclick = () => { if (doc.undo()) { ui.clip = null; afterHistory(); } };
  $('btnRedo').onclick = () => { if (doc.redo()) { ui.clip = null; afterHistory(); } };
  function afterHistory() { if (!track(P(), ui.sel)) ui.sel = P().tracks[0].id; changed(); paintAll(); }
  $('btnSnap').onclick = () => { change('snap', p => { p.snap = !p.snap; }); paintTop(); };
  const zoom = k => { const wrap = $('lanesWrap'), center = fr(wrap.scrollLeft + wrap.clientWidth / 2); ui.zoom = Math.max(4, Math.min(800, ui.zoom * k)); paintRuler(); paintLanes(); wrap.scrollLeft = px(center) - wrap.clientWidth / 2; scrollRuler(); };
  $('btnZoomIn').onclick = () => zoom(1.5); $('btnZoomOut').onclick = () => zoom(1 / 1.5);
  let waveRaf = 0;
  $('lanesWrap').addEventListener('scroll', () => { scrollRuler(); cancelAnimationFrame(waveRaf); waveRaf = requestAnimationFrame(drawWaves); });
  $('lanesWrap').addEventListener('wheel', e => { if (e.ctrlKey) { e.preventDefault(); zoom(e.deltaY < 0 ? 1.25 : .8); } }, {passive: false});
  addEventListener('resize', () => { if (!isFull()) return; paintLanes(); rack?.tick(live()); if (ui.rackMode === 'tune') pitchEditor?.draw(); });
  document.addEventListener('visibilitychange', () => {
    if (!phoneDevice || !isFull()) return;
    if (document.hidden) { if (ui.rec) stopRecording(); else if (ui.playing) stop(); }
  });

  document.addEventListener('keydown', e => {
    if (e.target.closest?.('input,select,textarea,dialog[open]')) return;
    const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
    if (mod && k === 'z') { e.preventDefault(); (e.shiftKey ? $('btnRedo') : $('btnUndo')).click(); }
    else if (mod && k === 'y') { e.preventDefault(); $('btnRedo').click(); }
    else if (mod) return;
    else if (e.target.closest?.('#peCanvas')) {
      if (e.key === ' ') { e.preventDefault(); $('btnPlay').click(); }
      return;
    }
    else if (e.key === ' ' && !e.target.closest?.('button,.tool-sticker')) { e.preventDefault(); $('btnPlay').click(); }
    else if (k === 's' && !e.target.closest?.('.tool-sticker')) split();
    else if ((e.key === 'Delete' || e.key === 'Backspace') && ui.clip) { e.preventDefault(); del(); }
    else if (k === 'r' && !e.target.closest?.('.tool-sticker')) $('btnRec').click();
    else if (e.key === 'Home') $('btnRewind').click();
    else if (e.key === '+' || e.key === '=') zoom(1.5);
    else if (e.key === '-') zoom(1 / 1.5);
  });

  // ===== 匯出 =====
  $('btnExport').onclick = () => {
    const p = P();
    $('exportMeta').textContent = fill(S.exportMeta, RATE, fmtTime(projectFrames(p) / RATE));
    $('exportList').innerHTML = p.tracks.filter(t => t.clips.length).map(t => `<li><span>${esc(trackName(t))}</span><span>${t.mute ? S.muted : `${fmtDb(t.vol)} · ${fmtPan(t.pan)} · ${fill(S.tools, t.bypassAll ? 0 : t.chain.filter(s => s.on).length)}`}</span></li>`).join('');
    $('exportStatus').textContent = '';
    $('limiterOn').checked = p.limiter;
    $('exportGo').disabled = false;
    $('exportDlg').showModal();
  };
  $('limiterOn').onchange = e => { change('limiter', p => { p.limiter = e.target.checked; }); sendParams(); };
  $('exportClose').onclick = () => $('exportDlg').close();
  // 混好整首、包成 24-bit WAV（桌機和手機共用）。沒有聲音可以匯出時回傳 null。
  async function renderWav(progress) {
    const p = P();
    // 一段一段混、一段一段寫進 WAV，不留整首的浮點數（4 分鐘可以少用約 90 MB）。
    let w = null;
    const r = await engine.exportMix(p, {progress,
      onChunk: (l, rr, at) => { if (!w) w = wav24Writer(engine.exportFrames(p), 2, RATE); w.write([l, rr], at); }});
    if (!r?.frames || !w) return null;
    window.__lastExport = {frames: r.frames, limiter: r.limiter, bytes: w.bytes.length}; // 給自動測試看
    return {bytes: w.bytes, seconds: r.frames / RATE, name: `${(p.name || S.untitled).replace(/[\\/:*?"<>|]/g, '_')}_ScissorSound.wav`,
      note: !p.limiter ? S.limiterOff : r.limiter.acted ? fill(S.limiterActed, Math.abs(r.limiter.maxReductionDb).toFixed(1)) : S.limiterNone};
  }
  $('exportGo').onclick = async () => {
    $('exportGo').disabled = true;
    const w = await renderWav(v => { $('exportStatus').textContent = fill(S.exporting, Math.round(v * 100)); });
    if (!w) { $('exportStatus').textContent = S.nothing; $('exportGo').disabled = false; return; }
    platform.files.save(w.name, w.bytes);
    $('exportStatus').textContent = `${S.exported} ${w.note}`;
    $('exportGo').disabled = false;
  };

  // ===== 每一格畫面 =====
  function frameLoop() {
    if (isSimple()) {
      mob.step();
    } else if (isFull() && ui.playing) {
      paintPlayhead();
      const wrap = $('lanesWrap'), x = px(ui.pos);
      if (x > wrap.scrollLeft + wrap.clientWidth - 40 || x < wrap.scrollLeft) wrap.scrollLeft = x - 80;
      if (ui.rackMode === 'tune') pitchEditor?.tick(ui.pos, ui.playing && !ui.rec); else rack?.tick(live());
      if (ui.rec && !ui.rec.counting) {
        const lane = document.querySelector(`.lane[data-track="${ui.rec.track}"]`);
        let box = lane?.querySelector('.rec-live');
        if (lane && !box) { box = document.createElement('div'); box.className = 'rec-live'; lane.append(box); }
        if (box) { box.style.left = `${px(ui.rec.from)}px`; box.style.width = `${Math.max(0, px(ui.pos - ui.rec.from))}px`; }
      }
    }
    requestAnimationFrame(frameLoop);
  }

  // ===== 啟動與手機首次介面選擇 =====
  const modeDlg = $('modeDlg');
  modeDlg?.addEventListener('cancel', e => { e.preventDefault(); });
  modeDlg?.addEventListener('close', () => {
    const picked = modeDlg.returnValue;
    modeDlg.returnValue = '';
    if (picked === 'full' || picked === 'simple') setMode(picked, {persist: true});
    else if (!mode) setMode('simple', {persist: false});
    if (notice) { toast(notice, 6000); notice = ''; }
  });

  sync();
  if (!phoneDevice) {
    ensureFullUi();
    $('shell').hidden = false;
    applyLang();
    paintAll();
    if (notice) { toast(notice, 6000); notice = ''; }
  } else if (mode === 'simple' || mode === 'full') {
    document.documentElement.lang = htmlLang();
    document.title = S.title;
    applyModeDlgLang();
    setMode(mode, {persist: false});
    if (notice) { toast(notice, 6000); notice = ''; }
  } else {
    document.documentElement.lang = htmlLang();
    document.title = S.title;
    applyModeDlgLang();
    document.documentElement.classList.add('mode-choosing');
    modeDlg.showModal();
  }
  requestAnimationFrame(frameLoop);
  // 給自動測試用的唯讀窗口（不影響使用者）。
  return {doc, engine, ui, store, fetchAudio: id => sink.fetch(id), get project() { return P(); }, addTool: (tid, id) => change('tool', p => E.addTool(p, tid, id)), play, stop, record, stopRecording, importFiles, split, sync, save, sendParams, ensureAudio, get mob() { return isSimple() ? mob : null; }, get pitchEditor() { return pitchEditor; }, get mode() { return mode; }, get phoneDevice() { return phoneDevice; }, setMode, openPitchEditor, closePitchEditor};
}
