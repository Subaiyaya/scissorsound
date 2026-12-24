// SPDX-License-Identifier: AGPL-3.0-only
import {LANGS} from './lang.mjs';
import {tidy} from './tidy.mjs';

const $ = id => document.getElementById(id);
const CHUNK = 512 * 96, MAX_SECONDS = 480, MAX_BYTES = 300e6, BARS = 480;
const STAR = {auto: 'push', muffled: 'eq', uneven: 'ride', hissy: 'ess', thin: 'glue'};
const art = id => $('art-' + id).innerHTML.trim();
const binary = id => Uint8Array.from(atob($(id).textContent), c => c.charCodeAt(0));

let lang, song = null, scene = null, result = null, job = null, player = null, problem = null, note = '', opening = 0;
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
  for (const li of $('crew').children) li.querySelector('p').textContent = T().tools[li.dataset.tool];
  paint();
}

/* 情境與工具貼紙 */
for (const id of Object.keys(STAR)) {
  const b = document.createElement('button');
  b.type = 'button'; b.dataset.scene = id; b.className = 's-' + id;
  b.append(Object.assign(new Image(), {src: art(STAR[id]), alt: ''}), document.createElement('b'), document.createElement('span'));
  b.onclick = () => start(id);
  $('scenes').append(b);
}
for (const [id, name] of [['ride', 'Volume Babysitter'], ['eq', 'Tone Barber'], ['ess', 'Snake Silencer'], ['glue', 'Vocal Squeezer'], ['push', 'Loudness Bouncer']]) {
  const li = document.createElement('li'), h = document.createElement('b');
  li.dataset.tool = id; h.textContent = name; h.lang = 'en';
  li.append(Object.assign(new Image(), {src: art(id), alt: ''}), h, document.createElement('p'));
  $('crew').append(li);
}

/* 畫面狀態全部從這裡決定 */
const clock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
function paint() {
  $('empty').hidden = !!song;
  $('loaded').hidden = !song;
  if (song) { $('name').textContent = song.name ?? T().demoName; $('length').textContent = clock(song.buffer.duration); }
  $('alert').hidden = !problem;
  $('alert').textContent = problem ? T().errors[problem] : '';
  $('choose').disabled = $('demo').disabled = !!opening;
  $('choose').textContent = opening ? T().reading : T().choose;
  $('pickHint').textContent = !song ? T().needFile : note === 'cancelled' ? T().cancelled : T().step2Hint;
  for (const b of $('scenes').children) {
    b.disabled = !song;
    b.setAttribute('aria-pressed', !!song && b.dataset.scene === scene);
  }
  $('result').hidden = !job && !result;
  $('work').hidden = !job;
  $('done').hidden = !result || !!job;
  const side = player?.side ?? 'after';
  for (const s of ['before', 'after']) $(s).setAttribute('aria-pressed', s === side);
  $('play').textContent = player?.playing ? T().pause : T().play;
  $('save').disabled = note === 'saving';
  $('save').textContent = note === 'saving' ? T().saving : T().save;
  $('savedNote').textContent = note === 'saved' ? T().saved : '';
  if (result && !job) draw();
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
async function open(file, name) {
  if (opening) return;
  reset();
  const turn = opening = Date.now();
  paint();
  let kind = 'type';
  try {
    if (!('OfflineAudioContext' in window && 'WebAssembly' in window)) throw kind = 'old';
    if (file.size > MAX_BYTES) throw kind = 'big';
    const seconds = await probe(file); // 有些錄音程式不寫長度，會拿到 Infinity，留到解碼後再判斷
    if (Number.isFinite(seconds) && seconds > MAX_SECONDS + .5) throw kind = 'long';
    const data = await file.arrayBuffer(), rate = rateOf(data);
    const buffer = await new OfflineAudioContext(1, 1, rate % 44100 === 0 && rate ? 44100 : 48000).decodeAudioData(data);
    if (buffer.duration > MAX_SECONDS + .5) throw kind = 'long';
    if (buffer.duration < .5) throw kind = 'short';
    if (opening !== turn) return;
    song = {name, buffer, channels: Math.min(2, buffer.numberOfChannels), known: null, bars: null};
    opening = 0; paint();
    $('pick').scrollIntoView();
  } catch { opening = 0; fail(kind); }
}
function reset() { stopJob(); stop(); song = result = player = scene = problem = null; note = ''; }
$('choose').onclick = () => $('file').click();
$('file').onchange = () => { const f = $('file').files[0]; $('file').value = ''; if (f) open(f, f.name); };
$('demo').onclick = () => open(new Blob([binary('voice')], {type: 'audio/mpeg'}), null);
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

/* 處理：主畫面切小段給背景執行緒，做完一段收一段 */
let idle = null;
function hire() {
  if (idle) { const w = idle; idle = null; return w; }
  const url = URL.createObjectURL(new Blob([$('worker').textContent], {type: 'text/javascript'})), w = new Worker(url);
  const bytes = binary('core').buffer;
  w.postMessage({type: 'load', bytes}, [bytes]);
  return w;
}
function stopJob() { if (job) { job.worker.terminate(); job = null; } }
function bars(store, data, from, total) {
  for (let i = 0; i < data.length; ++i) {
    const k = Math.floor((from + i) * BARS / total), v = Math.abs(data[i]);
    if (v > store[k]) store[k] = v;
  }
}
function start(id) {
  if (!song) return;
  stopJob(); stop();
  scene = id; problem = null; note = '';
  const {buffer, channels} = song, frames = buffer.length, rate = buffer.sampleRate;
  const input = Array.from({length: channels}, (_, c) => buffer.getChannelData(c));
  let output, total, base = song.known ? 0 : .2, written = 0;
  const fresh = new Float32Array(BARS), first = song.bars ?? new Float32Array(BARS), began = performance.now();
  let worker;
  try { worker = hire(); output = new AudioBuffer({length: frames, numberOfChannels: channels, sampleRate: rate}); }
  catch { worker?.terminate(); return fail('other'); }
  const mine = job = {worker};
  const progress = v => {
    $('bar').style.setProperty('--p', v); $('bar').setAttribute('aria-valuenow', Math.round(v * 100));
  };
  const quit = kind => { if (job === mine) { stopJob(); scene = null; fail(kind); } };
  const send = (type, index, length) => {
    const from = index * CHUNK, size = Math.min(CHUNK, length - from);
    const audio = input.map(x => { const y = new Float32Array(size); if (from < frames) y.set(x.subarray(from, Math.min(frames, from + size))); return y; });
    worker.postMessage({type, index, audio}, audio.map(x => x.buffer));
  };
  const measure = index => {
    const from = index * CHUNK;
    if (from >= frames) return worker.postMessage({type: 'measured'});
    for (const x of input) { const part = x.subarray(from, from + CHUNK); tidy(part); bars(first, part, from, frames); }
    progress(base * from / frames);
    send('measure', index, frames);
  };
  worker.onerror = e => { e.preventDefault?.(); quit('other'); };
  worker.onmessage = ({data}) => {
    if (job !== mine) return;
    if (data.type === 'measure') measure(0);
    else if (data.type === 'measured') measure(data.index + 1);
    else if (data.type === 'silent') quit('silent');
    else if (data.type === 'error') quit(/CompileError|compil|validat|SIMD/i.test(data.message) ? 'old' : 'other');
    else if (data.type === 'ready') { song.known = data.known; song.bars = first; total = frames + data.latency; send('process', 0, total); }
    else if (data.type === 'processed') {
      const from = written;
      data.audio.forEach((x, c) => { output.copyToChannel(x, c, from); bars(fresh, x, from, frames); });
      written += data.audio[0].length;
      progress(base + (1 - base) * Math.min(1, (data.index + 1) * CHUNK / total));
      if ((data.index + 1) * CHUNK < total) send('process', data.index + 1, total);
      else worker.postMessage({type: 'finish'});
    } else if (data.type === 'done') {
      const at = player?.at ?? 0;
      idle = worker; job = null;
      result = {before: buffer, after: output, gains: data.gains, bars: [first, fresh], scene: id, ms: performance.now() - began, written, loudness: [data.known, data.after]};
      player = {side: 'after', at: Math.min(at, buffer.duration), playing: false};
      paint();
      $('done').scrollIntoView();
    }
  };
  progress(0);
  worker.postMessage({type: 'start', rate, channels, scene: id, known: song.known});
  paint();
  $('result').scrollIntoView();
}
$('cancel').onclick = () => { stopJob(); result = null; scene = null; note = 'cancelled'; paint(); $('pick').scrollIntoView(); };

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
  if (!result || job) return;
  player.side = to;
  if (player.playing) player.volumes.forEach((g, k) => {
    const t = audio.currentTime, goal = ['before', 'after'][k] === to ? result.gains[k] : 0;
    g.gain.cancelScheduledValues(t); g.gain.setValueAtTime(g.gain.value, t); g.gain.linearRampToValueAtTime(goal, t + .012);
  });
  paint();
}
$('before').onclick = () => side('before');
$('after').onclick = () => side('after');
$('play').onclick = () => { if (player.playing) { stop(); paint(); } else play(); };
$('seek').oninput = () => {
  const go = player.playing;
  stop(); player.at = $('seek').value / 1000 * result.before.duration;
  if (go) play(); else draw();
};
function draw() {
  const c = $('wave'), r = devicePixelRatio || 1, w = c.clientWidth, h = c.clientHeight;
  if (!w) return;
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
addEventListener('resize', () => { if (result && !job) draw(); });

/* 匯出 24-bit WAV */
$('save').onclick = async () => {
  note = 'saving'; paint();
  const mine = result, b = mine.after, ch = b.numberOfChannels, size = b.length * ch * 3, head = new DataView(new ArrayBuffer(44));
  const word = (o, s) => [...s].forEach((c, i) => head.setUint8(o + i, c.charCodeAt(0)));
  word(0, 'RIFF'); head.setUint32(4, 36 + size + (size & 1), true); word(8, 'WAVEfmt '); head.setUint32(16, 16, true);
  head.setUint16(20, 1, true); head.setUint16(22, ch, true); head.setUint32(24, b.sampleRate, true);
  head.setUint32(28, b.sampleRate * ch * 3, true); head.setUint16(32, ch * 3, true); head.setUint16(34, 24, true);
  word(36, 'data'); head.setUint32(40, size, true);
  const parts = [head.buffer], data = Array.from({length: ch}, (_, c) => b.getChannelData(c));
  for (let i = 0; i < b.length; i += CHUNK) {
    const n = Math.min(CHUNK, b.length - i), out = new Uint8Array(n * ch * 3);
    for (let j = 0, o = 0; j < n; ++j) for (let c = 0; c < ch; ++c) {
      const v = Math.max(-8388608, Math.min(8388607, Math.round(data[c][i + j] * 8388608)));
      out[o++] = v; out[o++] = v >> 8; out[o++] = v >> 16;
    }
    parts.push(out);
    if (i % (CHUNK * 8) === 0) await new Promise(r => setTimeout(r));
  }
  if (size & 1) parts.push(new Uint8Array(1));
  if (mine !== result) return;
  const a = document.createElement('a'), url = URL.createObjectURL(new Blob(parts, {type: 'audio/wav'}));
  a.href = url; a.download = `${(song.name ?? 'demo').replace(/\.[^.]+$/, '')}_ScissorSound.wav`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  note = 'saved'; paint();
};

// 先把每種語言的字型備好，切換時才不會閃一下別的字型。
for (const f of document.fonts ?? []) f.load().catch(() => {});
speak(guess());
document.fonts?.ready.then(() => { if (result && !job) draw(); });
// 給自動檢查看的唯讀狀態，不含任何對外功能。
Object.defineProperty(window, 'tryit', {value: {get state() { return {song, scene, result, working: !!job, player, problem}; }, get place() { return player && result ? place() : 0; }}});
