// SPDX-License-Identifier: AGPL-3.0-only
import {LANGS} from './lang.mjs';
import {tidy} from './tidy.mjs';
import {TOOLS, ORDER, PRESETS, preset, slots, defaults} from './tools.mjs';

const $ = id => document.getElementById(id);
const LIMIT = 30, MAX_SECONDS = 480, MAX_BYTES = 300e6, BARS = 480, STAR = {auto: 'push', muffled: 'eq', uneven: 'ride', hissy: 'ess', thin: 'glue', roomy: 'room', dry: 'space', pitchy: 'magnet'};
const art = id => $('art-' + id).innerHTML.trim();
const binary = id => Uint8Array.from(atob($(id).textContent), c => c.charCodeAt(0));
const fmt = (s, ...v) => s.replace(/\{([a-c])\}/g, (_, k) => v['abc'.indexOf(k)]);

let lang, song = null, scene = 'auto', chain = preset('auto'), result = null, busy = null, player = null, problem = null, note = '', opening = 0, rec = null;
const open$ = new Set(), more$ = new Set(), why$ = new Set(), band$ = {eq: 1};
const stats = {compile: {}, renders: 0, last: null};
const T = () => LANGS[lang];

/* 語言 */
const saved = (() => { try { return localStorage.getItem('ss-lang'); } catch { return null; } })();
function guess() {
  for (const want of [new URLSearchParams(location.search).get('lang'), saved, ...navigator.languages ?? []]) {
    if (!want) continue;
    if (LANGS[want]) return want;
    const near = Object.keys(LANGS).find(k => k.split('-')[0] === want.split('-')[0]);
    if (near) return near;
  }
  return 'en';
}
for (const [id, table] of Object.entries(LANGS)) {
  const b = document.createElement('button');
  b.type = 'button'; b.lang = id; b.textContent = table.name; b.dataset.lang = id;
  b.onclick = () => { try { localStorage.setItem('ss-lang', id); } catch {} speak(id); };
  $('langs').append(b);
}
function speak(id) {
  lang = id;
  document.documentElement.lang = id;
  document.title = T().title;
  for (const b of $('langs').children) b.setAttribute('aria-pressed', b.dataset.lang === id);
  for (const e of document.querySelectorAll('[data-t]')) e.textContent = T()[e.dataset.t];
  const [one, two, ...cuts] = T().h1, span = (cls, text) => Object.assign(document.createElement(cls[0] === 'c' ? 'i' : 'span'), {className: cls, textContent: text});
  const line = span('line2', '');
  line.append(span('slip', two), ...cuts.map((c, i) => span(`cut c${i + 1}`, c)));
  $('h1').setAttribute('aria-label', T().h1.join(id === 'en' ? ' ' : ''));
  $('h1').replaceChildren(span('slab', one), line);
  for (const b of $('scenes').children) [b.querySelector('b').textContent, b.querySelector('span').textContent] = T().scenes[b.dataset.scene];
  $('scenes').setAttribute('aria-label', T().step2);
  $('seek').setAttribute('aria-label', T().seek);
  $('from').setAttribute('aria-label', T().windowTitle);
  build();
  paint();
}

/* 情境按鈕 */
for (const id of Object.keys(PRESETS)) {
  const b = document.createElement('button');
  b.type = 'button'; b.dataset.scene = id; b.className = 's-' + id;
  b.append(Object.assign(new Image(), {src: art(STAR[id]), alt: ''}), document.createElement('b'), document.createElement('span'));
  b.onclick = () => { scene = id; chain = preset(id); build(); render(true); };
  $('scenes').append(b);
}

/* 效果鏈：每次結構改變就整個重畫，參數拉動只改數字 */
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.filter(k => k != null)); return e; };
const icon = d => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); s.innerHTML = `<path d="${d}"/>`; return s; };
const decimals = step => step >= 1 ? 0 : step >= .1 ? 1 : 2;
function shown(p, v) {
  const t = T();
  if (p.type === 'toggle') return v ? t.on : t.off;
  if (p.type === 'select') return p.id === 'root' ? t.roots[v] : p.id === 'scale' ? t.scales[v] : t.eqTypes[v];
  if (p.unit === 'Hz' && v >= 1000) return `${(v / 1000).toFixed(v >= 10000 ? 1 : 2)} kHz`;
  const unit = p.unit === 'st' ? '' : p.unit;
  return `${v > 0 && /^(gain|pitch|formant|range|bias)/.test(p.id) ? '+' : ''}${v.toFixed(decimals(p.step))}${unit && unit !== ':1' ? ' ' : ''}${unit}`;
}
const toSlider = (p, v) => p.type === 'log' ? Math.round(1000 * Math.log(v / p.min) / Math.log(p.max / p.min)) : v;
const fromSlider = (p, x) => p.type === 'log' ? Math.round(p.min * (p.max / p.min) ** (x / 1000) * 10) / 10 : Number(x);
function control(slot, p, label) {
  const v = slot.values[p.id], name = el('span', {className: 'k-name', textContent: label}), out = el('output', {textContent: shown(p, v)});
  const changed = x => { slot.values[p.id] = x; out.textContent = shown(p, x); changedChain(); };
  if (p.type === 'toggle') {
    const b = el('button', {type: 'button', className: 'mini-switch', textContent: shown(p, v)});
    b.setAttribute('role', 'switch'); b.setAttribute('aria-checked', !!v); b.dataset.param = p.id;
    b.onclick = () => { const x = slot.values[p.id] ? 0 : 1; b.setAttribute('aria-checked', !!x); b.textContent = shown(p, x); changed(x); if (slot.id === 'eq') build(); };
    return el('div', {className: 'knob k-toggle'}, name, b);
  }
  if (p.type === 'select') {
    const list = p.id === 'root' ? T().roots : p.id === 'scale' ? T().scales : T().eqTypes;
    const s = el('select', {}, ...list.map((text, i) => p.id === 'scale' && i === 0 ? null : el('option', {value: i, textContent: text})));
    s.value = v; s.dataset.param = p.id; s.onchange = () => changed(Number(s.value));
    return el('label', {className: 'knob k-select'}, name, s);
  }
  const r = el('input', {type: 'range', min: p.type === 'log' ? 0 : p.min, max: p.type === 'log' ? 1000 : p.max, step: p.type === 'log' ? 1 : p.step, value: toSlider(p, v)});
  r.dataset.param = p.id;
  r.oninput = () => changed(fromSlider(p, r.value));
  return el('label', {className: 'knob'}, el('span', {className: 'k-top'}, name, out), r);
}
function panel(slot, k) {
  const t = T().tools[slot.id], list = TOOLS[slot.id].params, wrap = el('div', {className: 'panel'});
  let mine = list;
  if (slot.id === 'eq') {
    const n = band$.eq, chips = el('div', {className: 'bands', role: 'group'});
    chips.setAttribute('aria-label', T().tools.eq.params.freq);
    for (let i = 1; i <= 8; ++i) {
      const b = el('button', {type: 'button', className: 'chip', textContent: i});
      b.setAttribute('aria-pressed', i === n); b.classList.toggle('lit', !!slot.values['on' + i]);
      b.setAttribute('aria-label', fmt(T().eqBand, i)); b.onclick = () => { band$.eq = i; build(); };
      chips.append(b);
    }
    wrap.append(chips, el('p', {className: 'band-name', textContent: fmt(T().eqBand, n)}));
    mine = list.filter(p => p.id.endsWith(String(n)) && p.id.replace(/\d+$/, '') + n === p.id);
  }
  const label = p => t.params[p.id.replace(/\d+$/, '')] ?? p.id;
  const main = mine.filter(p => p.show === 'main'), extra = mine.filter(p => p.show === 'more'), key = slot.id;
  wrap.append(el('div', {className: 'knobs'}, ...main.map(p => control(slot, p, label(p)))));
  if (extra.length) {
    const b = el('button', {type: 'button', className: 'link', textContent: more$.has(key) ? T().moreClose : T().moreOpen});
    b.setAttribute('aria-expanded', more$.has(key));
    b.onclick = () => { more$.has(key) ? more$.delete(key) : more$.add(key); build(); };
    wrap.append(b);
    if (more$.has(key)) wrap.append(el('div', {className: 'knobs more'}, ...extra.map(p => control(slot, p, label(p)))));
  }
  const w = el('button', {type: 'button', className: 'link why', textContent: T().why});
  w.setAttribute('aria-expanded', why$.has(key));
  w.onclick = () => { why$.has(key) ? why$.delete(key) : why$.add(key); build(); };
  const reset = el('button', {type: 'button', className: 'link', textContent: T().reset});
  reset.onclick = () => { slot.values = defaults(slot.id); build(); changedChain(); };
  wrap.append(el('div', {className: 'links'}, w, reset));
  if (why$.has(key)) wrap.append(el('p', {className: 'note-slip', textContent: t.why}));
  return wrap;
}
function build() {
  const list = $('chain'), focus = document.activeElement, keep = focus?.closest?.('.slot') && [focus.closest('.slot').dataset.tool, focus.dataset.role ?? focus.dataset.param ?? focus.className];
  list.replaceChildren();
  chain.forEach((slot, k) => {
    const t = T().tools[slot.id], li = el('li', {className: 'slot' + (slot.on ? ' on' : '')});
    li.dataset.tool = slot.id;
    const up = el('button', {type: 'button', className: 'move'}, icon('M12 5l7 8h-4.5v6h-5v-6H5z')), down = el('button', {type: 'button', className: 'move'}, icon('M12 19l-7-8h4.5V5h5v6H19z'));
    up.setAttribute('aria-label', `${t.nick} ${T().up}`); down.setAttribute('aria-label', `${t.nick} ${T().down}`);
    up.dataset.role = 'up'; down.dataset.role = 'down';
    up.disabled = k === 0; down.disabled = k === chain.length - 1;
    const swap = d => { [chain[k], chain[k + d]] = [chain[k + d], chain[k]]; build(); changedChain(); };
    up.onclick = () => swap(-1); down.onclick = () => swap(1);
    const sw = el('button', {type: 'button', className: 'switch', textContent: slot.on ? T().on : T().off});
    sw.setAttribute('role', 'switch'); sw.setAttribute('aria-checked', slot.on); sw.setAttribute('aria-label', `${t.nick} ${TOOLS[slot.id].name}`); sw.dataset.role = 'switch';
    sw.onclick = () => { slot.on = !slot.on; build(); changedChain(); };
    const opener = el('button', {type: 'button', className: 'open', textContent: open$.has(slot.id) ? T().fold : T().adjust});
    opener.setAttribute('aria-expanded', open$.has(slot.id)); opener.dataset.role = 'open';
    opener.onclick = () => { open$.has(slot.id) ? open$.delete(slot.id) : open$.add(slot.id); build(); };
    const name = el('b', {className: 'brand', textContent: TOOLS[slot.id].name}); name.lang = 'en';
    li.append(el('div', {className: 'slot-top'},
      el('span', {className: 'num', textContent: k + 1, title: fmt(T().slot, k + 1)}),
      el('img', {src: art(slot.id), alt: ''}),
      el('div', {className: 'who'}, el('span', {className: 'nick', textContent: t.nick}), name, el('p', {className: 'role', textContent: t.role})),
      el('div', {className: 'side'}, sw, el('div', {className: 'moves'}, up, down), opener)));
    if (open$.has(slot.id)) li.append(panel(slot, k));
    list.append(li);
  });
  if (keep) { // 重畫後把焦點放回原本那顆按鈕，鍵盤使用者才不會迷路
    const li = list.querySelector(`[data-tool="${keep[0]}"]`), again = li && (li.querySelector(`[data-role="${keep[1]}"]`) ?? li.querySelector(`[data-param="${keep[1]}"]`));
    if (again && !again.disabled) again.focus({preventScroll: true});
  }
  for (const b of $('scenes').children) b.setAttribute('aria-pressed', b.dataset.scene === scene);
}
function changedChain() { scene = null; for (const b of $('scenes').children) b.setAttribute('aria-pressed', false); render(); }

/* 畫面狀態全部從這裡決定 */
const clock = (s, tenths) => `${Math.floor(s / 60)}:${(tenths ? (s % 60).toFixed(1).padStart(4, '0') : String(Math.floor(s % 60)).padStart(2, '0'))}`;
function paint() {
  const t = T(), recording = !!rec;
  $('empty').hidden = !!song || recording;
  $('rec').hidden = !recording;
  $('loaded').hidden = !song || recording;
  if (song) {
    $('name').textContent = song.name ?? (song.kind === 'rec' ? t.recName : t.demoName);
    $('length').textContent = clock(song.buffer.duration);
    $('retake').hidden = song.kind !== 'rec';
    $('window').hidden = song.buffer.duration <= LIMIT + .05;
    if (!$('window').hidden) { $('windowText').textContent = fmt(t.windowFrom, clock(song.start, true), clock(song.start + clipSeconds(), true)); overview(); }
  }
  if (recording) paintRec();
  $('alert').hidden = !problem;
  $('alert').textContent = problem ? t.errors[problem] : '';
  for (const b of ['choose', 'demo', 'record']) $(b).disabled = !!opening;
  $('choose').textContent = opening ? t.reading : t.choose;
  $('pickHint').textContent = song ? t.step2Hint : t.needFile;
  for (const b of $('scenes').children) { b.disabled = !song; b.setAttribute('aria-pressed', !!song && b.dataset.scene === scene); }
  const first = busy && !result;
  $('wait').hidden = !!song;
  $('wait').textContent = t.needFile;
  $('work').hidden = !first;
  $('workText').textContent = t.working;
  $('done').hidden = !result;
  $('busy').textContent = busy && result ? t.rendering : '';
  $('busy').classList.toggle('on', !!(busy && result));
  const side = player?.side ?? 'after';
  for (const s of ['before', 'after']) $(s).setAttribute('aria-pressed', s === side);
  $('play').textContent = player?.playing ? t.pause : t.play;
  $('save').disabled = !result;
  if (result) {
    $('took').textContent = fmt(t.took, result.before.duration.toFixed(1), (result.ms / 1000).toFixed(2));
    $('allOff').hidden = result.used.length > 0;
    draw();
  }
  if ($('export').open) paintExport();
}
function fail(kind) { problem = kind; paint(); $('alert').scrollIntoView({block: 'center'}); }

/* 開檔案 */
function rateOf(b) { // 從檔頭找取樣率，讓 44.1 kHz 的歌維持 44.1 kHz
  const v = new DataView(b), text = (o, n) => String.fromCharCode(...new Uint8Array(b, o, n)), end = b.byteLength;
  if (end < 64) return 0;
  if (text(0, 4) === 'RIFF') for (let o = 12; o + 24 < end; o += 8 + v.getUint32(o + 4, true) + (v.getUint32(o + 4, true) & 1)) if (text(o, 4) === 'fmt ') return v.getUint32(o + 12, true);
  if (text(0, 4) === 'fLaC') return v.getUint32(18) >>> 12;
  const bytes = new Uint8Array(b);
  if (text(4, 4) === 'ftyp') {
    for (let o = 8; o + 36 < end; ++o) if (bytes[o] === 109 && bytes[o + 1] === 112 && bytes[o + 2] === 52 && bytes[o + 3] === 97) return v.getUint16(o + 28);
    return 0;
  }
  let o = text(0, 3) === 'ID3' ? 10 + (bytes[6] << 21 | bytes[7] << 14 | bytes[8] << 7 | bytes[9]) : 0;
  for (const stop = Math.min(end - 4, o + 8192); o < stop; ++o) if (bytes[o] === 255 && (bytes[o + 1] & 0xE6) === 0xE2 && (bytes[o + 2] >> 2 & 3) < 3) {
    return [44100, 48000, 32000][bytes[o + 2] >> 2 & 3] / [4, 0, 2, 1][bytes[o + 1] >> 3 & 3];
  }
  return 0;
}
function probe(file) { // 解碼前先問長度，免得兩小時的檔案把記憶體塞爆
  return new Promise(done => {
    const a = document.createElement('audio'), url = URL.createObjectURL(file);
    const end = v => { clearTimeout(timer); URL.revokeObjectURL(url); a.removeAttribute('src'); done(v); };
    const timer = setTimeout(end, 4000, null);
    a.muted = true; a.preload = 'metadata';
    a.onloadedmetadata = () => end(a.duration);
    a.onerror = () => end(null);
    a.src = url;
  });
}
async function open(file, name, kind = 'file') {
  if (opening) return;
  reset();
  const turn = opening = Date.now();
  paint();
  let why = 'type';
  try {
    if (!('OfflineAudioContext' in window && 'WebAssembly' in window)) throw why = 'old';
    if (file.size > MAX_BYTES) throw why = 'big';
    const seconds = await probe(file); // 有些錄音程式不寫長度，會拿到 Infinity，留到解碼後再判斷
    if (Number.isFinite(seconds) && seconds > MAX_SECONDS + .5) throw why = 'long';
    const data = await file.arrayBuffer(), rate = rateOf(data);
    const buffer = await new OfflineAudioContext(1, 1, rate % 44100 === 0 && rate ? 44100 : 48000).decodeAudioData(data);
    if (buffer.duration > MAX_SECONDS + .5) throw why = 'long';
    if (buffer.duration < .5) throw why = 'short';
    if (opening !== turn) return;
    opening = 0;
    use({name, buffer, kind});
  } catch { opening = 0; fail(why); }
}
function use({name, buffer, kind}) {
  song = {name, buffer, kind, start: 0, channels: Math.min(2, buffer.numberOfChannels), bars: null};
  if (!scene && chain.every(s => !s.on)) { scene = 'auto'; chain = preset('auto'); }
  build(); paint(); render(true);
  $('pick').scrollIntoView();
}
function reset() { quitRec(); stopJob(); stop(); song = result = player = problem = null; note = ''; }
$('choose').onclick = () => $('file').click();
$('file').onchange = () => { const f = $('file').files[0]; $('file').value = ''; if (f) open(f, f.name); };
$('demo').onclick = () => open(new Blob([binary('voice')], {type: 'audio/mpeg'}), null, 'demo');
$('change').onclick = () => { reset(); paint(); };
let hover = 0;
const carries = e => [...e.dataTransfer?.types ?? []].includes('Files');
addEventListener('dragenter', e => { if (carries(e)) { ++hover; $('drop').classList.add('over'); } });
addEventListener('dragleave', e => { if (carries(e) && --hover <= 0) { hover = 0; $('drop').classList.remove('over'); } });
addEventListener('dragover', e => { if (carries(e)) e.preventDefault(); });
addEventListener('drop', e => {
  if (!carries(e)) return;
  e.preventDefault(); hover = 0; $('drop').classList.remove('over');
  const f = e.dataTransfer.files[0];
  if (f) open(f, f.name);
});

/* 長檔案：挑 30 秒 */
const clipSeconds = () => Math.min(LIMIT, song.buffer.duration);
function overview() {
  const c = $('overview'), r = devicePixelRatio || 1, w = c.clientWidth, h = c.clientHeight, b = song.buffer;
  if (!w) return;
  if (!song.bars) {
    song.bars = new Float32Array(BARS);
    for (let ch = 0; ch < song.channels; ++ch) { const x = b.getChannelData(ch); for (let i = 0; i < x.length; ++i) { const k = Math.floor(i * BARS / x.length), v = Math.abs(x[i]); if (v > song.bars[k]) song.bars[k] = v; } }
  }
  if (c.width !== Math.round(w * r)) { c.width = Math.round(w * r); c.height = Math.round(h * r); }
  const g = c.getContext('2d'), n = Math.min(BARS, Math.floor(w / 3)), top = Math.max(...song.bars, 1e-6);
  const a = song.start / b.duration, z = (song.start + clipSeconds()) / b.duration;
  g.setTransform(r, 0, 0, r, 0, 0); g.clearRect(0, 0, w, h);
  for (let i = 0; i < n; ++i) {
    let m = 0; for (let j = Math.floor(i * BARS / n); j < Math.ceil((i + 1) * BARS / n); ++j) m = Math.max(m, song.bars[j]);
    const v = Math.max(2, m / top * (h - 8)), inside = i / n >= a && i / n < z;
    g.fillStyle = inside ? '#C32B20' : 'rgba(25,24,21,.25)';
    g.fillRect(i * w / n, (h - v) / 2, w / n - 1, v);
  }
  $('frame').style.left = `${a * 100}%`; $('frame').style.width = `${(z - a) * 100}%`;
  $('from').value = Math.round(song.start / Math.max(.001, b.duration - clipSeconds()) * 1000);
}
$('from').oninput = () => {
  if (!song) return;
  song.start = Math.round($('from').value / 1000 * (song.buffer.duration - clipSeconds()) * 10) / 10;
  paint(); render();
};

/* 錄音：只在這一頁處理，最多 30 秒，時間到自己停 */
const recNow = () => rec?.frames / (rec?.rate || 48000) || 0;
function paintRec() {
  const t = T(), s = Math.min(LIMIT, recNow());
  $('recNote').textContent = rec.phase === 'ask' ? t.recAsk : rec.phase === 'idle' ? t.recReady : '';
  $('recTime').textContent = clock(s, true);
  $('recLeft').textContent = rec.phase === 'live' ? fmt(t.recLeft, Math.ceil(LIMIT - s - 1e-9)) : '';
  $('timebar').style.setProperty('--p', s / LIMIT); $('timebar').setAttribute('aria-valuenow', s.toFixed(1));
  const db = 20 * Math.log10(Math.max(rec.level, 1e-5)), fill = Math.max(0, Math.min(1, (db + 60) / 60));
  $('meter').style.setProperty('--v', fill); $('meter').style.setProperty('--h', Math.max(0, Math.min(1, (20 * Math.log10(Math.max(rec.hold, 1e-5)) + 60) / 60)));
  $('meter').setAttribute('aria-valuenow', Math.round(Math.max(-60, db)));
  $('recLevelNote').textContent = rec.phase !== 'live' || rec.frames < rec.rate * .5 ? '' : rec.hold > .89 ? t.recLoud : rec.hold < .05 ? t.recQuiet : t.recGood;
  $('recGo').textContent = rec.phase === 'live' ? t.recStop : t.recStart;
  $('recGo').disabled = rec.phase === 'ask';
  $('raw').disabled = rec.phase !== 'idle';
}
function recorder() { reset(); problem = null; rec = {phase: 'idle', frames: 0, level: 0, hold: 0, rate: 48000, chunks: []}; paint(); $('recGo').focus(); }
$('record').onclick = recorder;
$('retake').onclick = recorder;
$('recCancel').onclick = () => { quitRec(); paint(); };
$('recGo').onclick = () => rec?.phase === 'live' ? finishRec() : startRec();
async function startRec() {
  if (!navigator.mediaDevices?.getUserMedia) return failRec(window.isSecureContext === false ? 'nosecure' : 'nomic');
  const clean = $('raw').checked, mine = rec;
  // 音訊環境要在按下去的當下建立，Safari 才肯讓它跑。
  let ctx;
  try { ctx = new AudioContext({sampleRate: 48000}); } catch { ctx = new AudioContext(); }
  mine.ctx = ctx;
  ctx.resume().catch(() => {});
  rec.phase = 'ask'; paint();
  try {
    // 預設關掉降噪、回音消除、自動音量：這些會把唱歌的大小聲和尾音吃掉。
    mine.stream = await navigator.mediaDevices.getUserMedia({audio: {echoCancellation: clean, noiseSuppression: clean, autoGainControl: clean, channelCount: {ideal: 1}}});
  } catch (e) {
    if (mine !== rec) return ctx.close().catch(() => {});
    return failRec(e?.name === 'NotAllowedError' || e?.name === 'SecurityError' ? 'denied' : 'nomic');
  }
  if (mine !== rec) { ctx.close().catch(() => {}); return mine.stream.getTracks().forEach(t => t.stop()); }
  if (navigator.audioSession) navigator.audioSession.type = 'play-and-record';
  try {
    let source;
    try { source = ctx.createMediaStreamSource(mine.stream); } catch {
      // Firefox 等瀏覽器不肯把不同取樣率的麥克風接進來：改用麥克風自己的取樣率重建一次。
      ctx.close().catch(() => {});
      const native = mine.stream.getAudioTracks()[0]?.getSettings?.().sampleRate;
      mine.ctx = ctx = native ? new AudioContext({sampleRate: native}) : new AudioContext();
      source = ctx.createMediaStreamSource(mine.stream);
    }
    await ctx.resume();
    if (mine !== rec) return;
    const tap = ctx.createScriptProcessor(2048, 1, 1), mute = ctx.createGain();
    mute.gain.value = 0; // 只錄不監聽，喇叭不會出聲，也不會回授
    Object.assign(mine, {source, tap, mute, rate: ctx.sampleRate, phase: 'live', limit: Math.round(LIMIT * ctx.sampleRate)});
    tap.onaudioprocess = e => {
      if (mine !== rec || mine.phase !== 'live') return;
      const x = e.inputBuffer.getChannelData(0), n = Math.min(x.length, mine.limit - mine.frames);
      let peak = 0;
      for (let i = 0; i < n; ++i) { const v = Math.abs(x[i]); if (v > peak) peak = v; }
      mine.chunks.push(x.slice(0, n)); mine.frames += n;
      mine.level = Math.max(peak, mine.level * .85); mine.hold = Math.max(peak, mine.hold * .97); mine.peak = Math.max(mine.peak ?? 0, peak);
      if (mine.frames >= mine.limit) finishRec(); // 樣本數鎖：正好 30.0 秒，多的樣本直接丟掉
    };
    source.connect(tap); tap.connect(mute); mute.connect(ctx.destination);
    // 時鐘鎖：就算手機切到背景、音框停送，30.5 秒一到也一定收尾、放掉麥克風。
    mine.timer = setTimeout(() => { if (mine === rec && mine.phase === 'live') finishRec(); }, (LIMIT + .5) * 1000);
  } catch {
    return mine === rec ? failRec('nomic') : undefined;
  }
  const tick = () => { if (mine === rec && mine.phase === 'live') { paintRec(); mine.frame = requestAnimationFrame(tick); } };
  paint(); tick();
}
function quitRec() {
  if (!rec) return;
  const r = rec; rec = null;
  cancelAnimationFrame(r.frame); clearTimeout(r.timer);
  r.stream?.getTracks().forEach(t => t.stop());
  try { r.source?.disconnect(); r.tap?.disconnect(); r.mute?.disconnect(); } catch {}
  if (r.tap) r.tap.onaudioprocess = null;
  r.ctx?.close().catch(() => {});
  if (navigator.audioSession) navigator.audioSession.type = 'playback';
  return r;
}
function failRec(kind) { quitRec(); fail(kind); }
function finishRec() {
  const r = quitRec();
  if (!r) return;
  stats.lastRec = {frames: r.frames, rate: r.rate, seconds: r.frames / r.rate, peak: r.peak ?? 0, limit: r.limit};
  if (r.frames < r.rate * .5) return fail('short');
  const buffer = new AudioBuffer({length: r.frames, numberOfChannels: 1, sampleRate: r.rate}), x = buffer.getChannelData(0);
  let at = 0; for (const c of r.chunks) { x.set(c, at); at += c.length; }
  if (r.rate === 44100 || r.rate === 48000) return use({name: null, buffer, kind: 'rec'});
  // 少見的取樣率（例如藍牙耳機 16 kHz）先轉成 48 kHz，工具都習慣這個。
  const length = Math.min(Math.round(LIMIT * 48000), Math.round(r.frames * 48000 / r.rate)), off = new OfflineAudioContext(1, length, 48000), src = off.createBufferSource();
  src.buffer = buffer; src.connect(off.destination); src.start();
  off.startRendering().then(b => use({name: null, buffer: b, kind: 'rec'}), () => fail('other'));
}

/* 處理：背景執行緒留著，九款模組各只編譯一次；設定一改就叫停舊的，換新的一輪 */
let worker = null, jobs = 0, timer = 0, queued = false;
const sent = new Set(), decoded = {};
function hire() {
  if (worker) return worker;
  const url = URL.createObjectURL(new Blob([$('worker').textContent], {type: 'text/javascript'}));
  worker = new Worker(url); sent.clear();
  worker.onerror = e => { e.preventDefault?.(); retire(); busy = null; fail('other'); };
  worker.onmessage = ({data}) => {
    if (!busy || data.job !== busy.job) return;
    if (data.type === 'progress') progress(data.value);
    else if (data.type === 'silent') { busy = null; result = null; stop(); fail('silent'); }
    else if (data.type === 'error') { busy = null; retire(); fail(/CompileError|compil|validat|SIMD/i.test(data.message) ? 'old' : 'other'); }
    else if (data.type === 'done') finished(data);
  };
  return worker;
}
function retire() { worker?.terminate(); worker = null; sent.clear(); }
function stopJob() { clearTimeout(timer); queued = false; if (busy) { worker?.postMessage({type: 'stop'}); busy = null; } }
function progress(v) { $('bar').style.setProperty('--p', v); $('bar').setAttribute('aria-valuenow', Math.round(v * 100)); $('busy').style.setProperty('--p', v); }
function clip() {
  const b = song.buffer, rate = b.sampleRate, from = Math.round(song.start * rate), n = Math.min(b.length - from, Math.round(LIMIT * rate));
  return Array.from({length: song.channels}, (_, c) => b.getChannelData(c).slice(from, from + n));
}
function render(now) {
  clearTimeout(timer); queued = false;
  if (!song) return;
  if (!now) { queued = true; timer = setTimeout(render, 250, true); if ($('export').open) paintExport(); return; }
  problem = null;
  const list = slots(chain), audio = clip(), before = audio.map(x => x.slice()), modules = {}, w = hire();
  for (const {id} of list) if (!sent.has(id)) {
    decoded[id] ??= binary('core-' + id).buffer;
    modules[id] = decoded[id].slice(0); sent.add(id);
  }
  busy = {job: ++jobs, list, before, rate: song.buffer.sampleRate, began: performance.now()};
  progress(0);
  w.postMessage({type: 'render', job: busy.job, rate: busy.rate, audio, slots: list, modules}, [...audio.map(x => x.buffer), ...Object.values(modules)]);
  paint();
}
function finished(data) {
  const job = busy; busy = null;
  for (const x of job.before) tidy(x);
  const make = list => { const b = new AudioBuffer({length: list[0].length, numberOfChannels: list.length, sampleRate: job.rate}); list.forEach((x, c) => b.copyToChannel(x, c)); return b; };
  const peaks = list => { const out = new Float32Array(BARS); for (const x of list) for (let i = 0; i < x.length; ++i) { const k = Math.floor(i * BARS / x.length), v = Math.abs(x[i]); if (v > out[k]) out[k] = v; } return out; };
  const at = player ? place() : 0, again = !!player?.playing;
  stop();
  result = {before: make(job.before), after: make(data.audio), gains: data.gains, bars: [peaks(job.before), peaks(data.audio)], used: job.list.map(s => s.id), values: job.list, ms: data.ms, loudness: [data.before, data.after], tools: data.tools, latency: data.latency, gain: data.gain};
  Object.assign(stats.compile, data.compile); stats.renders++; stats.last = {ms: data.ms, wall: performance.now() - job.began, tools: data.tools, seconds: result.before.duration};
  player = {side: player?.side ?? 'after', at: Math.min(at, result.before.duration), playing: false};
  paint();
  if (again) play();
}

/* 播放：兩份聲音同一瞬間開始，切換只是換誰出聲 */
let audio = null;
function stop() {
  if (!player?.playing) return;
  player.at = place();
  player.playing = false;
  for (const s of player.sources) { s.onended = null; s.stop(); s.disconnect(); }
  cancelAnimationFrame(player.frame);
}
const place = () => player.playing ? Math.min(result.before.duration, Math.max(player.at, player.at + audio.currentTime - player.zero)) : player.at;
async function play() {
  if (navigator.audioSession) navigator.audioSession.type = 'playback';
  audio ??= new AudioContext();
  const now = player;
  await audio.resume();
  if (now !== player || player.playing) return;
  if (player.at >= result.before.duration - .02) player.at = 0;
  const zero = audio.currentTime + .03;
  player.volumes = ['before', 'after'].map((side, k) => {
    const g = audio.createGain();
    g.gain.value = side === player.side ? result.gains[k] : 0;
    g.connect(audio.destination);
    return g;
  });
  player.sources = ['before', 'after'].map((side, k) => {
    const s = audio.createBufferSource();
    s.buffer = result[side]; s.connect(player.volumes[k]); s.start(zero, player.at);
    return s;
  });
  player.zero = zero; player.playing = true;
  player.sources[1].onended = () => { stop(); player.at = 0; paint(); };
  const tick = () => { if (now === player && player.playing) { draw(); player.frame = requestAnimationFrame(tick); } };
  paint(); tick();
}
function side(to) {
  if (!result) return;
  player.side = to;
  if (player.playing) player.volumes.forEach((g, k) => {
    const t = audio.currentTime, goal = ['before', 'after'][k] === to ? result.gains[k] : 0;
    g.gain.cancelScheduledValues(t); g.gain.setValueAtTime(g.gain.value, t); g.gain.linearRampToValueAtTime(goal, t + .012);
  });
  paint();
}
$('before').onclick = () => side('before');
$('after').onclick = () => side('after');
$('play').onclick = () => { if (!result) return; if (player.playing) { stop(); paint(); } else play(); };
$('seek').oninput = () => {
  const go = player.playing;
  stop(); player.at = $('seek').value / 1000 * result.before.duration;
  if (go) play(); else draw();
};
function draw() {
  const c = $('wave'), r = devicePixelRatio || 1, w = c.clientWidth, h = c.clientHeight;
  if (!w || !result) return;
  if (c.width !== Math.round(w * r)) { c.width = Math.round(w * r); c.height = Math.round(h * r); }
  const g = c.getContext('2d'), k = player.side === 'after' ? 1 : 0, at = place() / result.before.duration;
  g.setTransform(r, 0, 0, r, 0, 0); g.clearRect(0, 0, w, h);
  const n = Math.min(BARS, Math.floor(w / 4)), top = Math.max(...result.bars[0].map(v => v * result.gains[0]), ...result.bars[1].map(v => v * result.gains[1]), 1e-6);
  const level = (q, i) => { let m = 0; for (let j = Math.floor(i * BARS / n); j < Math.ceil((i + 1) * BARS / n); ++j) m = Math.max(m, result.bars[q][j]); return m * result.gains[q] / top * (h - 16); };
  for (const [q, color] of [[1 - k, 'rgba(25,24,21,.14)'], [k, k ? '#C32B20' : '#191815']]) for (let i = 0; i < n; ++i) {
    const v = Math.max(2, level(q, i));
    g.fillStyle = color; g.globalAlpha = q === k && i / n > at ? .5 : 1;
    g.fillRect(i * w / n, (h - v) / 2, w / n - 1.4, v);
  }
  g.globalAlpha = 1; g.fillStyle = '#191815'; g.fillRect(Math.min(w - 3, at * w), 0, 3, h);
  if (document.activeElement !== $('seek') || player.playing) $('seek').value = Math.round(at * 1000);
  $('time').textContent = `${clock(place())} / ${clock(result.before.duration)}`;
  $('seek').setAttribute('aria-valuetext', $('time').textContent);
}
addEventListener('resize', () => { if (result) draw(); if (song && !$('window').hidden) overview(); });

/* 匯出：先開小視窗確認內容，再存成 24-bit WAV */
function paintExport() {
  const t = T(), b = result?.after;
  if (!b) return;
  $('exportInfo').textContent = fmt(t.exportInfo, b.sampleRate, b.numberOfChannels > 1 ? t.stereo : t.mono, b.duration.toFixed(1));
  $('exportList').replaceChildren(...(result.used.length ? result.used.map(id => { const n = el('b', {textContent: TOOLS[id].name}); n.lang = 'en'; return el('li', {}, n, el('span', {textContent: ` ${t.tools[id].nick}`})); }) : [el('li', {textContent: t.exportNone})]));
  // 設定剛改、還在重剪時先不給存，存下來的一定是畫面上這組設定的結果。
  const stale = !!busy || queued;
  $('exportGo').disabled = note === 'saving' || stale;
  $('exportGo').textContent = note === 'saving' ? t.saving : stale ? t.rendering : t.exportGo;
  $('savedNote').textContent = note === 'saved' ? t.saved : '';
}
$('save').onclick = () => { if (!result) return; note = ''; paintExport(); $('export').showModal(); $('exportGo').focus(); };
$('exportClose').onclick = () => $('export').close();
$('export').addEventListener('click', e => { if (e.target === $('export')) $('export').close(); });
$('exportGo').onclick = async () => {
  if (busy || queued || !result) return;
  note = 'saving'; paintExport();
  const mine = result, b = mine.after, ch = b.numberOfChannels, size = b.length * ch * 3, head = new DataView(new ArrayBuffer(44));
  const word = (o, s) => [...s].forEach((c, i) => head.setUint8(o + i, c.charCodeAt(0)));
  word(0, 'RIFF'); head.setUint32(4, 36 + size + (size & 1), true); word(8, 'WAVEfmt '); head.setUint32(16, 16, true);
  head.setUint16(20, 1, true); head.setUint16(22, ch, true); head.setUint32(24, b.sampleRate, true);
  head.setUint32(28, b.sampleRate * ch * 3, true); head.setUint16(32, ch * 3, true); head.setUint16(34, 24, true);
  word(36, 'data'); head.setUint32(40, size, true);
  const out = new Uint8Array(size + (size & 1)), data = Array.from({length: ch}, (_, c) => b.getChannelData(c));
  for (let j = 0, o = 0; j < b.length; ++j) for (let c = 0; c < ch; ++c) {
    const v = Math.max(-8388608, Math.min(8388607, Math.round(data[c][j] * 8388608)));
    out[o++] = v; out[o++] = v >> 8; out[o++] = v >> 16;
  }
  await new Promise(r => setTimeout(r));
  if (mine !== result) { note = ''; return paintExport(); }
  const a = document.createElement('a'), url = URL.createObjectURL(new Blob([head.buffer, out], {type: 'audio/wav'}));
  const base = song.kind === 'rec' ? 'recording' : (song.name ?? 'demo').replace(/\.[^.]+$/, '');
  a.href = url; a.download = `${base}_ScissorSound.wav`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  note = 'saved'; paintExport();
};

// 先把每種語言的字型備好，切換時才不會閃一下別的字型。
for (const f of document.fonts ?? []) f.load().catch(() => {});
speak(guess());
document.fonts?.ready.then(() => { if (result) draw(); });
// 給自動檢查看的唯讀狀態，不含任何對外功能。
Object.defineProperty(window, 'tryit', {value: {
  get state() { return {song, scene, chain, result, working: !!busy || queued, player, problem, rec: rec && {phase: rec.phase, frames: rec.frames, rate: rec.rate, level: rec.level, hold: rec.hold}, stats}; },
  get place() { return player && result ? place() : 0; }
}});
