// SPDX-License-Identifier: AGPL-3.0-only
// 用真的瀏覽器操作網頁，全程靜音。用法：node web/page-test.mjs 瀏覽器 部分 [截圖資料夾]
// 部分：flow 情境與匯出、edit 自己排鏈與調參數、files 各種檔案與挑 30 秒、rec 麥克風（Chromium 假裝置）、looks 三語版面與截圖、long 九款全開速度
import {createServer} from 'node:http';
import {readFileSync, writeFileSync, mkdirSync, truncateSync, appendFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {voice} from './signal.mjs';
import {LANGS} from './app/lang.mjs';
import {ORDER} from './app/tools.mjs';
import {tidy} from './app/tidy.mjs';

const {chromium, firefox, webkit} = await import(process.env.PW ? pathToFileURL(resolve(process.env.PW)) : 'playwright');
const [name, part, shots = 'build-web/shots'] = process.argv.slice(2);
const dist = process.env.DIST ?? 'build-web/site', tmp = resolve(process.env.TMP_DIR ?? 'build-web/tmp'), bad = [], notes = [], data = {};
mkdirSync(tmp, {recursive: true}); mkdirSync(shots, {recursive: true});
const check = (ok, what) => { if (!ok) { bad.push(what); console.log('不過：' + what); } };

function wav(file, audio, rate, format = 'float') {
  const size = {float: 4, pcm16: 2, pcm8: 1}[format], ch = audio.length, n = audio[0].length, b = Buffer.alloc(44 + n * ch * size);
  b.write('RIFF'); b.writeUInt32LE(36 + n * ch * size, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(format === 'float' ? 3 : 1, 20); b.writeUInt16LE(ch, 22); b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * ch * size, 28); b.writeUInt16LE(ch * size, 32); b.writeUInt16LE(size * 8, 34);
  b.write('data', 36); b.writeUInt32LE(n * ch * size, 40);
  for (let i = 0, o = 44; i < n; ++i) for (let c = 0; c < ch; ++c, o += size) {
    const v = audio[c][i];
    if (size === 4) b.writeFloatLE(v, o); else if (size === 2) b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(v * 32767))), o); else b.writeUInt8(128 + Math.round(v * 127), o);
  }
  writeFileSync(`${tmp}/${file}`, b);
  return `${tmp}/${file}`;
}
function unwav(b) {
  const ch = b.readUInt16LE(22), n = b.readUInt32LE(40) / 3 / ch, out = Array.from({length: ch}, () => new Float32Array(n));
  for (let i = 0, o = 44; i < n; ++i) for (let c = 0; c < ch; ++c, o += 3) out[c][i] = b.readIntLE(o, 3) / 8388608;
  return {riff: b.toString('latin1', 0, 4), wave: b.toString('latin1', 8, 12), rate: b.readUInt32LE(24), bits: b.readUInt16LE(34), out};
}

const visits = [], html = readFileSync(`${dist}/index.html`);
const server = createServer((q, r) => { visits.push(`${q.method} ${q.url}`); r.setHeader('content-type', 'text/html; charset=utf-8'); r.end(html); });
await new Promise(r => server.listen(0, '127.0.0.1', r));
const home = `http://127.0.0.1:${server.address().port}/`;
// 假麥克風播的是合成人聲（不是嗶聲），喇叭全程靜音。
const micFile = wav('mic.wav', voice(48000, 1, 12), 48000, 'pcm16');
const browser = await {chromium, firefox, webkit}[name].launch({
  channel: process.env.CHANNEL || undefined,
  args: name === 'chromium' ? ['--mute-audio', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${micFile}`] : [],
  firefoxUserPrefs: name === 'firefox' ? {'media.volume_scale': '0.0'} : undefined
});
const DESK = {viewport: {width: 1440, height: 900}}, PHONE = {viewport: {width: 375, height: 812}, deviceScaleFactor: 2, hasTouch: true, ...(name === 'firefox' ? {} : {isMobile: true})};
async function visit(options = {}, url = home + '?lang=zh-TW') {
  const context = await browser.newContext({...DESK, acceptDownloads: true, ...options}), page = await context.newPage();
  page.outside = [];
  page.on('request', q => { if (!/^(data|blob):/.test(q.url())) page.outside.push(`${q.method()} ${q.url()}`); });
  page.on('pageerror', e => check(false, `網頁錯誤 ${e.message}`));
  page.on('console', m => { if (m.type() === 'error' && !page.expected) check(false, `主控台錯誤 ${m.text()}`); });
  const start = Date.now();
  await page.goto(url);
  await page.waitForFunction(() => window.tryit && document.querySelectorAll('#chain .slot').length === 9);
  page.ready = Date.now() - start;
  return page;
}
const settled = page => page.waitForFunction(() => tryit.state.song || tryit.state.problem, null, {timeout: 60000});
const finish = page => page.waitForFunction(() => !tryit.state.working && (tryit.state.result || tryit.state.problem), null, {timeout: 90000});
const fresh = async (page, before) => { await page.waitForFunction(n => tryit.state.stats.renders > n && !tryit.state.working, before, {timeout: 90000}); };
const renders = page => page.evaluate(() => tryit.state.stats.renders);
async function load(page, file) {
  await page.setInputFiles('#file', file); await settled(page);
  const problem = await page.evaluate(() => tryit.state.problem);
  if (problem) return problem;
  await finish(page);
  return page.evaluate(() => tryit.state.problem);
}
const info = page => page.evaluate(() => {
  const {song, result: r} = tryit.state;
  return {rate: r.after.sampleRate, channels: r.after.numberOfChannels, frames: r.after.length, full: song.buffer.length, start: song.start, gains: r.gains, gain: r.gain, loudness: r.loudness, values: r.values, latency: r.latency, ms: r.ms, tools: r.tools};
});
async function download(page) {
  await page.click('#save');
  await page.waitForSelector('#export[open]');
  const [d] = await Promise.all([page.waitForEvent('download'), page.click('#exportGo')]);
  const got = {name: d.suggestedFilename(), ...unwav(readFileSync(await d.path()))};
  await page.waitForFunction(() => document.querySelector('#savedNote').textContent.length > 0);
  await page.click('#exportClose');
  return got;
}
const pull = (page, expr) => page.evaluate(expr => { // 從瀏覽器拿出 Float32Array，避免 JSON 吃掉精度
  const list = eval(expr);
  return list.map(x => { const u = new Uint8Array(x.buffer, x.byteOffset, x.byteLength); let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); });
}, expr).then(all => all.map(s => { const b = Buffer.from(s, 'base64'); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); }));
const clipOf = page => pull(page, `(() => { const s = tryit.state.song, b = s.buffer, from = Math.round(s.start * b.sampleRate), n = tryit.state.result.before.length; return Array.from({length: s.channels}, (_, c) => b.getChannelData(c).slice(from, from + n)); })()`);

// 和原生版逐款依序處理的結果比，多出的只有 24-bit 取整。
let reference = null;
async function againstNative(page, saved, tag) {
  if (process.env.NO_NATIVE) return NaN; // 本機 Windows 沒有 Linux 原生對照程式時才用，雲端一律要比
  reference ??= await (async () => {
    const native = await import('./native.mjs'), {Chain} = await import('./app/engine.mjs');
    return {...native, Chain, modules: Object.fromEntries(ORDER.map(id => [id, readFileSync(`${native.build}/${id}-simd.wasm`)]))};
  })();
  const {limit, difference, store, native, build, scratch, Chain, modules} = reference, i = await info(page), input = await clipOf(page);
  const chain = await Chain.open(modules, i.rate, i.channels, i.values);
  check(chain.latency === i.latency, `${tag} 延遲 ${chain.latency} / ${i.latency}`);
  let y = input.map(v => { const z = new Float32Array(v.length + chain.latency); z.set(v); tidy(z); tidy(z, i.gain); return z; });
  i.values.forEach(({id, set}, k) => { store(`${scratch}/in.f32`, y); y = native(chain.tools[k], id, i.rate, i.channels, {set}).audio; });
  const d = difference(saved.out, y.map(v => v.slice(chain.latency)));
  chain.close();
  check(d.max <= limit.max_abs && !d.bad, `${tag} 和原生差 ${d.max}`);
  return d.max;
}
function validWav(saved, tag, rate, channels, frames) {
  check(saved.riff === 'RIFF' && saved.wave === 'WAVE' && saved.bits === 24 && saved.rate === rate && saved.out.length === channels && saved.out[0].length === frames, `${tag} 匯出格式 ${saved.rate}/${saved.bits}/${saved.out.length}/${saved.out[0]?.length}`);
  check(saved.out.every(v => v.every(Number.isFinite)) && saved.out.some(v => v.some(s => Math.abs(s) > .01)), `${tag} 匯出是靜音或有壞值`);
}
const outsideOk = (page, tag) => check(page.outside.length === 1 && page.outside[0].startsWith('GET '), `${tag} 多出連線 ${page.outside}`);

if (part === 'flow') {
  const jobs = [[44100, 1, 'auto'], [48000, 2, 'muffled'], [44100, 2, 'uneven'], [48000, 1, 'hissy'], [44100, 1, 'thin'], [48000, 2, 'roomy'], [44100, 2, 'dry'], [48000, 1, 'pitchy']];
  let worst = 0;
  for (const [rate, channels, scene] of jobs) {
    // 播放那組用 20 秒：雲端無聲音效卡的時鐘比真實快，6 秒可能在按暫停前就播完。
    const page = await visit(), tag = `${rate} Hz ${channels} 聲道 ${scene}`, x = voice(rate, channels, scene === 'muffled' ? 20 : 6);
    check(await load(page, wav(`${rate}-${channels}.wav`, x, rate)) === null, `${tag} 沒跑完`);
    if (scene !== 'auto') { const n = await renders(page); await page.click(`[data-scene=${scene}]`); await fresh(page, n); }
    const i = await info(page), saved = await download(page);
    check(i.rate === rate && i.channels === channels && i.frames === x[0].length, `${tag} 長度或格式變了 ${JSON.stringify(i).slice(0, 200)}`);
    validWav(saved, tag, rate, channels, x[0].length);
    check(saved.name === `${rate}-${channels}_ScissorSound.wav`, `${tag} 檔名 ${saved.name}`);
    const gap = i.loudness[0].value + 20 * Math.log10(i.gains[0]) - i.loudness[1].value - 20 * Math.log10(i.gains[1]);
    check(Math.abs(gap) < 1e-6, `${tag} 前後音量差 ${gap}`);
    check(i.values.map(s => s.id).join() === ORDER.filter(id => i.values.some(s => s.id === id)).join(), `${tag} 順序不是預設`);
    worst = Math.max(worst, await againstNative(page, saved, tag));
    if (scene === 'muffled') { // 播放與切換
      await page.evaluate(() => { window.starts = []; const f = AudioBufferSourceNode.prototype.start; AudioBufferSourceNode.prototype.start = function (...a) { starts.push(a); return f.apply(this, a); }; });
      await page.click('#play');
      await page.waitForFunction(() => tryit.place > .4, null, {timeout: 8000}).catch(() => check(false, '播放沒有前進'));
      const s = await page.evaluate(() => starts);
      check(s.length === 2 && s[0][0] === s[1][0] && s[0][1] === s[1][1], '前後兩份沒有同時開始');
      for (const [button, k] of [['#before', 0], ['#after', 1], ['#before', 0]]) {
        await page.click(button); await page.waitForTimeout(120);
        const [v, g, count] = await page.evaluate(() => [tryit.state.player.volumes.map(n => n.gain.value), tryit.state.result.gains, starts.length]);
        check(Math.abs(v[k] - g[k]) < 1e-3 && Math.abs(v[1 - k]) < 1e-3 && count === 2, `切換 ${button} 音量不對 ${v}`);
      }
      await page.click('#play');
      await page.waitForFunction(() => !tryit.state.player.playing, null, {timeout: 3000}).catch(() => {});
      const at = await page.evaluate(() => [tryit.place, tryit.state.player.playing, document.querySelector('#play').textContent]); await page.waitForTimeout(150);
      const later = await page.evaluate(() => [tryit.place, tryit.state.player.playing, tryit.state.stats.renders]);
      check(at[0] === later[0] && !later[1], `暫停後還在走 ${JSON.stringify([at, later])}`);
      await page.focus('#seek'); await page.keyboard.press('End');
      check(await page.evaluate(() => tryit.place) > 19.9, '鍵盤拉不到結尾');
    }
    outsideOk(page, tag);
    await page.context().close();
  }
  notes.push(`8 個情境匯出檔和原生版最大差 ${worst.toExponential(2)}`);
  // 就算有人改壞程式想往外傳，瀏覽器也會擋。
  const page = await visit(); page.expected = true;
  const count = visits.length;
  const blocked = await page.evaluate(async () => { const r = []; for (const f of [() => fetch('/upload', {method: 'POST', body: 'x'}), () => new Promise((a, b) => { const q = new XMLHttpRequest(); q.onload = a; q.onerror = b; q.open('POST', '/upload'); q.send('x'); })]) try { await f(); r.push(false); } catch { r.push(true); } navigator.sendBeacon?.('/upload', 'x'); return r; });
  await page.waitForTimeout(300);
  check(blocked.every(Boolean) && visits.length === count, `上傳沒被擋住 ${visits.slice(count)}`);
  await page.context().close();
}

if (part === 'edit') {
  const page = await visit(), x = voice(48000, 2, 8);
  check(await load(page, wav('edit.wav', x, 48000)) === null, '自訂鏈沒跑完');
  const step = async (what, act) => { const n = await renders(page); await act(); await fresh(page, n); notes.push(`${what}：重剪 ${(await page.evaluate(() => tryit.state.stats.last.wall / 1000)).toFixed(2)} 秒`); };
  const slot = id => `#chain .slot[data-tool=${id}]`;
  await step('打開 Space Inflater', () => page.click(`${slot('space')} [data-role=switch]`));
  await step('打開 Pitch Magnet', () => page.click(`${slot('magnet')} [data-role=switch]`));
  await step('打開 Room Shaver', () => page.click(`${slot('room')} [data-role=switch]`));
  await step('Loudness Bouncer 往前移', async () => { for (let k = 0; k < 2; ++k) await page.click(`${slot('push')} [data-role=up]`); });
  await page.click(`${slot('glue')} [data-role=open]`);
  await step('調 Vocal Squeezer 擠多少', () => page.locator(`${slot('glue')} input[data-param=amount]`).fill('80'));
  await page.click(`${slot('glue')} .links .why`);
  check(await page.isVisible(`${slot('glue')} .note-slip`), '小紙條沒打開');
  await page.click(`${slot('glue')} .panel > .link`);
  await step('調 Vocal Squeezer 比例', () => page.locator(`${slot('glue')} input[data-param=ratio]`).fill('6'));
  await page.click(`${slot('magnet')} [data-role=open]`);
  await step('Pitch Magnet 換 A 小調', async () => { await page.selectOption(`${slot('magnet')} select[data-param=root]`, '9'); await page.selectOption(`${slot('magnet')} select[data-param=scale]`, '3'); });
  await page.click(`${slot('eq')} [data-role=open]`);
  await page.click(`${slot('eq')} .chip >> nth=3`);
  await step('Tone Barber 第 4 段', () => page.click(`${slot('eq')} [data-param=on4]`));
  await step('Tone Barber 第 4 段頻率', () => page.locator(`${slot('eq')} input[data-param=freq4]`).fill('500'));
  // 剛改完設定就按匯出：重剪完之前不能存，存下來的一定是新設定
  await page.locator(`${slot('glue')} input[data-param=amount]`).fill('81');
  await page.click('#save'); await page.waitForSelector('#export[open]');
  check(await page.isDisabled('#exportGo'), '重剪中還能匯出');
  await page.waitForFunction(() => !tryit.state.working && !document.querySelector('#exportGo').disabled, null, {timeout: 90000});
  await page.click('#exportClose');
  await page.locator(`${slot('glue')} input[data-param=amount]`).fill('80'); await page.waitForFunction(() => !tryit.state.working, null, {timeout: 90000});
  const i = await info(page), order = i.values.map(s => s.id);
  check(order.join() === 'click,room,magnet,ride,eq,ess,push,glue,space', `順序 ${order}`);
  const glue = i.values.find(s => s.id === 'glue').set, eq = i.values.find(s => s.id === 'eq').set, magnet = i.values.find(s => s.id === 'magnet').set;
  check(glue.amount === 80 && glue.ratio === 6 && eq.on4 === 1 && Math.abs(eq.freq4 - 20 * 1000 ** .5) < 1 && magnet.root === 9 && magnet.scale === 3, `參數沒帶到 ${JSON.stringify({glue, eq: eq.freq4, magnet})}`);
  const saved = await download(page);
  validWav(saved, '自訂鏈', 48000, 2, x[0].length);
  notes.push(`自訂鏈（${order.length} 款、改過順序與參數）和原生最大差 ${(await againstNative(page, saved, '自訂鏈')).toExponential(2)}`);
  // 全部關掉時聽到的就是原音（只對齊音量）
  for (const id of order) await page.click(`${slot(id)} [data-role=switch]`);
  await page.waitForFunction(() => !tryit.state.working && tryit.state.result.used.length === 0, null, {timeout: 30000});
  check(await page.isVisible('#allOff'), '全關沒有提示');
  outsideOk(page, '自訂鏈');
  await page.context().close();
}

if (part === 'files') {
  const quiet = [new Float32Array(48000 * 2)], dirty = voice(48000, 2, 3);
  dirty.forEach(v => { v[5000] = NaN; v[9000] = Infinity; v.fill(NaN, 20000, 20100); });
  writeFileSync(`${tmp}/fake.mp3`, '這不是音檔'.repeat(200));
  writeFileSync(`${tmp}/huge.wav`, ''); truncateSync(`${tmp}/huge.wav`, 301e6);
  const cases = [
    ['silent', wav('silent.wav', quiet, 48000)], ['type', `${tmp}/fake.mp3`], ['big', `${tmp}/huge.wav`],
    ['long', wav('long.wav', [new Float32Array(8000 * 540)], 8000, 'pcm8')], ['short', wav('short.wav', voice(48000, 1, .2), 48000)],
    [null, wav('dirty.wav', dirty, 48000)], [null, wav('phone.wav', voice(16000, 1, 3), 16000, 'pcm16')], [null, wav('hires.wav', voice(96000, 2, 2), 96000)],
    [null, 'web/app/fixtures/voice.mp3'], [null, 'web/app/fixtures/voice.m4a']
  ];
  const page = await visit(); page.expected = true;
  for (const [want, file] of cases) {
    const got = await load(page, file);
    check(got === want, `${file} 應該是 ${want}，結果 ${got}`);
    if (want) {
      check(await page.textContent('#alert') === LANGS['zh-TW'].errors[want] && await page.isVisible('#alert'), `${want} 沒有顯示說明`);
    } else if (!got) {
      const saved = await download(page), i = await info(page);
      validWav(saved, file, i.rate, i.channels, i.frames);
      check([44100, 48000].includes(i.rate), `${file} 取樣率 ${i.rate}`);
      if (/voice\.m/.test(file)) check(i.rate === 44100, `${file} 取樣率沒保留`);
    }
    if (await page.isVisible('#change')) await page.click('#change');
  }
  // 超過 30 秒：只剪一段，可以拖拉換位置
  const song = voice(44100, 2, 75), file = wav('song75.wav', song, 44100, 'pcm16');
  check(await load(page, file) === null, '75 秒檔案沒跑完');
  check(await page.isVisible('#window'), '長檔案沒有出現挑 30 秒');
  let i = await info(page);
  check(i.frames === 30 * 44100 && i.full === 75 * 44100 && i.start === 0, `長檔案第一段 ${i.frames}/${i.full}/${i.start}`);
  const n = await renders(page);
  await page.locator('#from').fill('1000'); await fresh(page, n);
  i = await info(page);
  check(i.start === 45 && i.frames === 30 * 44100, `拉到最後 start=${i.start} frames=${i.frames}`);
  const clip = await clipOf(page), want = song.map(v => v.slice(45 * 44100, 75 * 44100));
  let worst = 0; clip.forEach((v, c) => v.forEach((s, k) => { worst = Math.max(worst, Math.abs(s - Math.round(want[c][k] * 32767) / 32768)); }));
  check(worst <= 1 / 32768, `剪下的段落和原檔對不上 ${worst}`); // 瀏覽器解 16-bit 的取整方式不一，差距要在一個刻度內；剪錯位置會差到 0.1 以上
  check(await page.textContent('#windowText') === '0:45.0 到 1:15.0', `挑段文字 ${await page.textContent('#windowText')}`);
  validWav(await download(page), '75 秒挑段', 44100, 2, 30 * 44100);
  await page.screenshot({path: `${shots}/挑30秒-${name}.png`});
  notes.push('75 秒檔案只剪 30 秒、拖到最後是 0:45.0～1:15.0，取樣和原檔一致');
  await page.click('#change');
  await page.click('#demo'); await settled(page); await finish(page);
  check((await info(page)).rate === 44100, '示範歌聲');
  check(page.outside.length === 1, `多出連線 ${page.outside}`);
  await page.context().close();
  // 雙擊開啟
  const local = await visit({}, pathToFileURL(resolve(`${dist}/index.html`)).href);
  await local.click('#demo'); await settled(local); await finish(local);
  check(await local.evaluate(() => !!tryit.state.result), '雙擊開啟不能用');
  check(local.outside.every(u => u.startsWith('GET file:')), `雙擊開啟有連線 ${local.outside}`);
  await local.context().close();
}

if (part === 'rec') {
  if (name !== 'chromium') throw new Error('麥克風測試只用 Chromium 的假裝置');
  const page = await visit();
  await page.evaluate(() => { window.asked = []; const f = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices); navigator.mediaDevices.getUserMedia = c => { asked.push(JSON.parse(JSON.stringify(c))); return f(c).then(s => { window.track = s.getAudioTracks()[0]; return s; }); }; });
  // 短錄：音量表要動、時間要走，按停之後整條鏈處理、能匯出
  await page.click('#record');
  check(!(await page.isChecked('#raw')), '降噪預設應該關著');
  await page.click('#recGo');
  await page.waitForFunction(() => tryit.state.rec?.phase === 'live' && tryit.state.rec.frames > 48000 * .6, null, {timeout: 15000});
  const levels = [];
  for (let k = 0; k < 6; ++k) { levels.push(await page.evaluate(() => [+document.querySelector('#meter').getAttribute('aria-valuenow'), document.querySelector('#recTime').textContent])); await page.waitForTimeout(250); }
  check(new Set(levels.map(l => l[0])).size > 1 && Math.max(...levels.map(l => l[0])) > -40, `音量表沒動 ${JSON.stringify(levels)}`);
  check(new Set(levels.map(l => l[1])).size > 3, `時間沒走 ${JSON.stringify(levels)}`);
  const constraint = await page.evaluate(() => [asked[0].audio, track.getSettings()]);
  check(constraint[0].echoCancellation === false && constraint[0].noiseSuppression === false && constraint[0].autoGainControl === false, `沒有關掉處理 ${JSON.stringify(constraint)}`);
  notes.push(`麥克風設定：要求 ${JSON.stringify(constraint[0])}，實際 echoCancellation=${constraint[1].echoCancellation} noiseSuppression=${constraint[1].noiseSuppression} autoGainControl=${constraint[1].autoGainControl}`);
  await page.waitForTimeout(1200);
  await page.click('#recGo');
  await finish(page);
  let r = await page.evaluate(() => ({...tryit.state.stats.lastRec, kind: tryit.state.song.kind, duration: tryit.state.song.buffer.duration, used: tryit.state.result.used, live: track.readyState}));
  check(r.kind === 'rec' && r.seconds > 1.5 && r.seconds < 6 && r.peak > .05 && r.live === 'ended', `短錄 ${JSON.stringify(r)}`);
  check(await page.isVisible('#retake'), '沒有重錄按鈕');
  const short = await download(page);
  validWav(short, '短錄', r.rate, 1, r.frames);
  check(short.name === 'recording_ScissorSound.wav', `錄音檔名 ${short.name}`);
  notes.push(`短錄 ${r.seconds.toFixed(2)} 秒、峰值 ${r.peak.toFixed(2)}，經 ${r.used.length} 款處理，匯出和原生最大差 ${(await againstNative(page, short, '短錄')).toExponential(2)}`);
  // 錄滿：不按停，必須正好在 30.0 秒自己停
  await page.click('#retake');
  await page.check('#raw');
  await page.click('#recGo');
  await page.waitForFunction(() => tryit.state.rec?.frames > 48000 * 28.5, null, {timeout: 40000, polling: 20});
  const late = await page.evaluate(() => [document.querySelector('#recTime').textContent, document.querySelector('#recLeft').textContent]);
  await page.waitForFunction(() => !tryit.state.rec && tryit.state.song?.kind === 'rec', null, {timeout: 8000});
  r = await page.evaluate(() => ({...tryit.state.stats.lastRec, duration: tryit.state.song.buffer.duration, asked: asked.at(-1).audio}));
  check(r.frames === r.limit && r.frames === 30 * r.rate && r.duration === 30, `沒有正好 30 秒停 ${JSON.stringify(r)}`);
  check(r.asked.echoCancellation === true && r.asked.noiseSuppression === true && r.asked.autoGainControl === true, '降噪開關沒有作用');
  await finish(page);
  const full = await download(page), i = await info(page);
  validWav(full, '錄滿 30 秒', r.rate, 1, 30 * r.rate);
  notes.push(`錄滿：28.5 秒時畫面顯示 ${late.join('、')}，自動停在 ${r.frames} 個樣本（${r.rate} Hz × 30.000 秒），處理 ${(i.ms / 1000).toFixed(2)} 秒，匯出和原生最大差 ${(await againstNative(page, full, '錄滿')).toExponential(2)}`);
  // 錄音中丟檔案進來：麥克風必須馬上放掉，畫面換成那個檔案
  const spy = `window.asked = []; const f = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices); navigator.mediaDevices.getUserMedia = c => f(c).then(s => { window.track = s.getAudioTracks()[0]; return s; });`;
  const swap = await visit();
  await swap.evaluate(spy);
  await swap.click('#record'); await swap.click('#recGo');
  await swap.waitForFunction(() => tryit.state.rec?.frames > 48000, null, {timeout: 15000});
  await swap.setInputFiles('#file', wav('swap.wav', voice(48000, 1, 4), 48000)); await settled(swap); await finish(swap);
  const sw = await swap.evaluate(() => ({rec: tryit.state.rec, track: track.readyState, kind: tryit.state.song.kind, hidden: document.querySelector('#rec').hidden}));
  check(sw.rec === null && sw.track === 'ended' && sw.kind === 'file' && sw.hidden, `錄音中丟檔沒有放掉麥克風 ${JSON.stringify(sw)}`);
  notes.push('錄音中丟檔案：麥克風立刻停止（track ended），改用丟進來的檔案');
  // 第一次接不上麥克風（取樣率不合）：自動改用麥克風的取樣率重試
  await swap.click('#change');
  await swap.evaluate(() => { const f = AudioContext.prototype.createMediaStreamSource; let once = true; AudioContext.prototype.createMediaStreamSource = function (...a) { if (once) { once = false; throw new DOMException('rate', 'NotSupportedError'); } return f.apply(this, a); }; });
  await swap.click('#record'); await swap.click('#recGo');
  await swap.waitForFunction(() => tryit.state.rec?.frames > 48000 * .5, null, {timeout: 15000}).catch(() => check(false, '取樣率重試後沒有開始錄'));
  await swap.click('#recCancel');
  check(await swap.evaluate(() => track.readyState) === 'ended', '取消錄音沒有放掉麥克風');
  // 怎樣都接不上：要顯示說明、放掉麥克風、按鈕不能卡住
  await swap.evaluate(() => { AudioContext.prototype.createMediaStreamSource = () => { throw new DOMException('rate', 'NotSupportedError'); }; });
  swap.expected = true;
  await swap.click('#record'); await swap.click('#recGo');
  await swap.waitForFunction(() => tryit.state.problem === 'nomic', null, {timeout: 10000}).catch(() => {});
  const stuck = await swap.evaluate(() => ({problem: tryit.state.problem, rec: tryit.state.rec, track: track.readyState, record: !document.querySelector('#record').disabled}));
  check(stuck.problem === 'nomic' && stuck.rec === null && stuck.track === 'ended' && stuck.record, `接不上麥克風時卡住 ${JSON.stringify(stuck)}`);
  notes.push('音訊圖建立失敗：先換取樣率重試成功；兩次都失敗時顯示說明並放掉麥克風');
  outsideOk(swap, '錄音例外'); await swap.context().close();
  // 音框停送（例如手機切背景）：30.5 秒的時鐘鎖也要收尾、放掉麥克風
  const frozen = await visit(); frozen.expected = true;
  await frozen.evaluate(spy);
  await frozen.evaluate(() => { AudioContext.prototype.createScriptProcessor = function () { return this.createGain(); }; });
  await frozen.click('#record'); await frozen.click('#recGo');
  await frozen.waitForFunction(() => tryit.state.rec?.phase === 'live', null, {timeout: 10000});
  const t0 = Date.now();
  await frozen.waitForFunction(() => tryit.state.rec === null, null, {timeout: 40000}).catch(() => {});
  const fz = await frozen.evaluate(() => ({rec: tryit.state.rec, track: track.readyState, problem: tryit.state.problem}));
  check(fz.rec === null && fz.track === 'ended' && fz.problem === 'short', `時鐘鎖沒有收尾 ${JSON.stringify(fz)}`);
  notes.push(`音框停送時鐘鎖：${((Date.now() - t0) / 1000).toFixed(1)} 秒後收尾、麥克風已放掉`);
  await frozen.context().close();
  // 拒絕麥克風要有說明
  const denied = await visit(); denied.expected = true;
  await denied.evaluate(() => { navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('no', 'NotAllowedError')); });
  await denied.click('#record'); await denied.click('#recGo');
  await denied.waitForFunction(() => tryit.state.problem === 'denied');
  check(await denied.textContent('#alert') === LANGS['zh-TW'].errors.denied, '拒絕麥克風沒有說明');
  outsideOk(page, '錄音'); outsideOk(denied, '拒絕麥克風');
  await page.context().close(); await denied.context().close();
}

if (part === 'looks') {
  const cut = page => page.evaluate(() => {
    const w = document.documentElement.clientWidth, out = [];
    if (document.documentElement.scrollWidth > w) out.push(`整頁寬 ${document.documentElement.scrollWidth} > ${w}`);
    for (const e of document.querySelectorAll('h1 *, h2, h3, p, b, button, a, summary, span, output, label, select, li')) {
      const r = e.getBoundingClientRect(), t = e.textContent.trim();
      if (!r.width || !t || e.closest('pre')) continue;
      if (r.left < -8 || r.right > w + 1) out.push(`超出畫面 ${t.slice(0, 20)} ${Math.round(r.left)}~${Math.round(r.right)}`);
      if (!['name', 'exportList'].includes(e.id) && e.tagName !== 'SELECT' && getComputedStyle(e).display !== 'inline' && (e.scrollWidth > e.clientWidth + 1 || !e.closest('h1,h2,h3,.ab,.scenes b') && e.scrollHeight > e.clientHeight + 6)) out.push(`文字被切 ${t.slice(0, 20)} ${e.scrollWidth}/${e.clientWidth} ${e.scrollHeight}/${e.clientHeight}`);
    }
    for (const b of document.querySelectorAll('button, select')) { const r = b.getBoundingClientRect(); if (r.width && r.height < 43.5) out.push(`按鈕太小 ${b.textContent.trim().slice(0, 12)} ${r.height}`); }
    const boxes = [...document.querySelectorAll('.scenes button, .slot, .drop, .h-text, .deck, .funnel')].map(e => [e, e.getBoundingClientRect()]).filter(([, r]) => r.width);
    for (const [a, p] of boxes) for (const [b, q] of boxes) if (a !== b && !a.contains(b) && !b.contains(a) && Math.min(p.right, q.right) - Math.max(p.left, q.left) > 8 && Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) > 8) out.push(`重疊 ${a.textContent.trim().slice(0, 10)} / ${b.textContent.trim().slice(0, 10)}`);
    return out;
  });
  const shot = async (page, file, full = false) => { await page.waitForTimeout(150); await page.screenshot({path: `${shots}/${file}.png`, fullPage: full}); };
  for (const [size, options] of [['桌面', DESK], ['手機', PHONE]]) {
    const page = await visit({...options, reducedMotion: 'reduce'});
    for (const [id, table] of Object.entries(LANGS)) {
      const tag = `${size}-${table.name}`, key = id === 'zh-TW' || id === 'en';
      if (await page.isVisible('#change')) await page.click('#change');
      while (await page.locator('#chain [data-role=open][aria-expanded=true]').count()) await page.locator('#chain [data-role=open][aria-expanded=true]').first().click();
      await page.click(`#langs [lang="${id}"]`); await page.evaluate(() => Promise.all([...document.fonts].map(f => f.load())).then(() => {}));
      for (const p of await cut(page)) check(false, `${tag} 開頭 ${p}`);
      await page.evaluate(() => scrollTo(0, 0)); await shot(page, `${tag}-1開頭`);
      if (name === 'chromium') { // 錄音中
        await page.click('#record'); await page.click('#recGo');
        await page.waitForFunction(() => tryit.state.rec?.frames > 48000 * 2.6, null, {timeout: 15000});
        for (const p of await cut(page)) check(false, `${tag} 錄音中 ${p}`);
        await page.locator('#drop').scrollIntoViewIfNeeded(); await shot(page, `${tag}-2錄音中`);
        await page.click('#recCancel');
      }
      await page.click('#demo'); await settled(page); await finish(page);
      // 整條鏈：開九款
      const n = await renders(page);
      while (await page.locator('#chain .slot:not(.on) [data-role=switch]').count()) await page.locator('#chain .slot:not(.on) [data-role=switch]').first().click();
      await fresh(page, n);
      for (const p of await cut(page)) check(false, `${tag} 九款全開 ${p}`);
      await page.locator('#studio').scrollIntoViewIfNeeded(); await page.evaluate(() => scrollBy(0, -60)); await shot(page, `${tag}-3效果鏈`);
      // 參數：打開 Tone Barber、Pitch Magnet 的細節和小紙條
      for (const t of ['eq', 'magnet']) {
        await page.click(`#chain .slot[data-tool=${t}] [data-role=open]`);
        for (const b of [`#chain .slot[data-tool=${t}] .panel > .link`, `#chain .slot[data-tool=${t}] .links .why`]) if (await page.getAttribute(b, 'aria-expanded') === 'false') await page.click(b);
      }
      for (const p of await cut(page)) check(false, `${tag} 參數 ${p}`);
      await page.locator('#chain .slot[data-tool=magnet]').scrollIntoViewIfNeeded(); await page.evaluate(() => scrollBy(0, -80)); await shot(page, `${tag}-4參數`);
      if (key) await shot(page, `${tag}-全頁`, true);
      // 匯出視窗
      await page.click('#save'); await page.waitForSelector('#export[open]');
      for (const p of await cut(page)) check(false, `${tag} 匯出視窗 ${p}`);
      await shot(page, `${tag}-5匯出`);
      await page.click('#exportClose');
      const used = await page.evaluate(() => [...document.fonts].filter(f => f.status === 'loaded').map(f => f.family.replaceAll('"', '')));
      check(used.length >= 2, `${tag} 字型沒載入 ${used}`);
      await page.click('[data-scene=auto]'); await finish(page);
    }
    outsideOk(page, size);
    await page.context().close();
  }
}

if (part === 'long') {
  // 首次載入到能操作的時間、九款各自編譯多久、30 秒立體聲九款全開要多久、畫面有沒有卡
  const page = await visit(), file = wav('song30.wav', voice(48000, 2, 30), 48000, 'pcm16');
  notes.push(`開頁到能操作 ${page.ready} 毫秒（含 ${(html.length / 1e6).toFixed(2)} MB 單一檔案，本機伺服器）`);
  while (await page.locator('#chain .slot:not(.on) [data-role=switch]').count()) await page.locator('#chain .slot:not(.on) [data-role=switch]').first().click();
  await page.evaluate(() => { window.gap = 0; let t = performance.now(); (function f() { const n = performance.now(); gap = Math.max(gap, n - t); t = n; window.beat = setTimeout(f, 4); })(); });
  check(await load(page, file) === null, '30 秒九款沒跑完');
  const gap = await page.evaluate(() => (clearTimeout(beat), gap)), i = await info(page), s = await page.evaluate(() => tryit.state.stats);
  check(i.values.length === 9 && i.frames === 30 * 48000, `九款全開 ${i.values.length} ${i.frames}`);
  check(gap < 250, `畫面卡住 ${Math.round(gap)} 毫秒`);
  Object.assign(data, {ready: page.ready, ms: i.ms, wall: s.last.wall, tools: i.tools, compile: s.compile, gap});
  notes.push(`30 秒立體聲九款全開：處理 ${(i.ms / 1000).toFixed(2)} 秒（按下到能聽 ${(s.last.wall / 1000).toFixed(2)} 秒），畫面最長停頓 ${Math.round(gap)} 毫秒`);
  notes.push(`各款：${i.tools.map(t => `${t.id} ${Math.round(t.ms)} ms`).join('、')}`);
  notes.push(`第一次編譯：${Object.entries(s.compile).map(([k, v]) => `${k} ${Math.round(v)} ms`).join('、')}`);
  // 重剪：改一個參數到能聽
  await page.click('#chain .slot[data-tool=glue] [data-role=open]');
  const n = await renders(page); await page.locator('#chain .slot[data-tool=glue] input[data-param=amount]').fill('70'); await fresh(page, n);
  notes.push(`改一個參數後重剪 ${(await page.evaluate(() => tryit.state.stats.last.wall / 1000)).toFixed(2)} 秒（模組已編譯）`);
  outsideOk(page, '九款全開');
  await page.context().close();
}
await browser.close(); server.close();
check(visits.every(v => /^GET \/(\?lang=[\w-]+)?$/.test(v)), `伺服器收到其他請求 ${visits.filter(v => !/^GET \/(\?lang=[\w-]+)?$/.test(v))}`);
const md = `### ${name} ${part}：${bad.length ? `不過 ${bad.length} 項` : '過'}\n${[...notes, ...bad.map(b => '不過：' + b)].map(v => `- ${v}`).join('\n')}\n`;
console.log(md);
writeFileSync(`${shots}/result-${name}-${part}.json`, JSON.stringify({name, part, bad, notes, data}, null, 1));
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
process.exit(bad.length ? 1 : 0);
