// SPDX-License-Identifier: AGPL-3.0-only
// 用真的瀏覽器操作網頁，全程靜音。用法：node web/page-test.mjs 瀏覽器 部分 [截圖資料夾]
// 部分：flow 操作與匯出、files 各種檔案、looks 三語版面、long 長歌
import {createServer} from 'node:http';
import {readFileSync, writeFileSync, mkdirSync, truncateSync, appendFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {voice} from './signal.mjs';
import {LANGS} from './app/lang.mjs';
import {SCENES, ORDER, inputGain} from './app/engine.mjs';

const {chromium, firefox, webkit} = await import(process.env.PW ? pathToFileURL(resolve(process.env.PW)) : 'playwright');
// 標題行距刻意壓得比字型小，上下沒有裁切，只檢查左右。
const [name, part, shots = 'build-web/shots'] = process.argv.slice(2);
const dist = process.env.DIST ?? 'build-web/site', tmp = process.env.TMP_DIR ?? 'build-web/tmp', bad = [], notes = [];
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
    if (size === 4) b.writeFloatLE(v, o); else if (size === 2) b.writeInt16LE(Math.round(v * 32767), o); else b.writeUInt8(128 + Math.round(v * 127), o);
  }
  writeFileSync(`${tmp}/${file}`, b);
  return `${tmp}/${file}`;
}
function unwav(b) {
  const ch = b.readUInt16LE(22), n = b.readUInt32LE(40) / 3 / ch, out = Array.from({length: ch}, () => new Float32Array(n));
  for (let i = 0, o = 44; i < n; ++i) for (let c = 0; c < ch; ++c, o += 3) out[c][i] = b.readIntLE(o, 3) / 8388608;
  return {rate: b.readUInt32LE(24), bits: b.readUInt16LE(34), out};
}

const visits = [], html = readFileSync(`${dist}/index.html`);
const server = createServer((q, r) => { visits.push(`${q.method} ${q.url}`); r.setHeader('content-type', 'text/html; charset=utf-8'); r.end(html); });
await new Promise(r => server.listen(0, '127.0.0.1', r));
const home = `http://127.0.0.1:${server.address().port}/`;
const browser = await {chromium, firefox, webkit}[name].launch({
  channel: process.env.CHANNEL || undefined,
  args: name === 'chromium' ? ['--mute-audio'] : [],
  firefoxUserPrefs: name === 'firefox' ? {'media.volume_scale': '0.0'} : undefined
});
async function visit(options = {}, url = home + '?lang=zh-TW') {
  const context = await browser.newContext({viewport: {width: 1280, height: 800}, acceptDownloads: true, ...options}), page = await context.newPage();
  page.outside = [];
  page.on('request', q => { if (!/^(data|blob):/.test(q.url())) page.outside.push(`${q.method()} ${q.url()}`); });
  page.on('pageerror', e => check(false, `網頁錯誤 ${e.message}`));
  page.on('console', m => { if (m.type() === 'error' && !page.expected) check(false, `主控台錯誤 ${m.text()}`); });
  await page.goto(url);
  return page;
}
const settled = page => page.waitForFunction(() => tryit.state.song || tryit.state.problem, null, {timeout: 60000});
const finish = page => page.waitForFunction(() => !tryit.state.working && (tryit.state.result || tryit.state.problem), null, {timeout: 90000});
async function run(page, file, scene) {
  await page.setInputFiles('#file', file); await settled(page);
  const problem = await page.evaluate(() => tryit.state.problem);
  if (problem) return problem;
  await page.click(`[data-scene=${scene}]`); await finish(page);
  return page.evaluate(() => tryit.state.problem);
}
const info = page => page.evaluate(() => {
  const {song, result: r} = tryit.state;
  return {rate: r.after.sampleRate, channels: r.after.numberOfChannels, frames: r.after.length, original: song.buffer.length, written: r.written, gains: r.gains, loudness: r.loudness, known: song.known, ms: r.ms};
});
async function download(page) {
  const [d] = await Promise.all([page.waitForEvent('download'), page.click('#save')]);
  return {name: d.suggestedFilename(), ...unwav(readFileSync(await d.path()))};
}
async function samples(page) { // 瀏覽器實際解出來的聲音
  const all = await page.evaluate(() => {
    const b = tryit.state.song.buffer;
    return Array.from({length: tryit.state.song.channels}, (_, c) => { const u = new Uint8Array(b.getChannelData(c).slice().buffer); let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); });
  });
  return all.map(s => { const b = Buffer.from(s, 'base64'); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); });
}

if (part === 'flow') {
  const {limit, difference, store, native, build} = await import('./native.mjs');
  const {Chain} = await import('./app/engine.mjs'), bytes = readFileSync(`${build}/chain.wasm`);
  const jobs = [[44100, 1, 'auto'], [48000, 2, 'muffled'], [44100, 2, 'uneven'], [48000, 1, 'hissy'], [44100, 1, 'thin']];
  let worst = 0;
  for (const [rate, channels, scene] of jobs) {
    const page = await visit(), tag = `${rate} Hz ${channels} 聲道 ${scene}`, x = voice(rate, channels, 6);
    check(await run(page, wav(`${rate}-${channels}.wav`, x, rate), scene) === null, `${tag} 沒跑完`);
    const i = await info(page), saved = await download(page), input = await samples(page);
    check(i.rate === rate && i.channels === channels && i.frames === x[0].length && i.written === i.frames, `${tag} 長度或格式變了 ${JSON.stringify(i)}`);
    check(saved.rate === rate && saved.bits === 24 && saved.out.length === channels && saved.name === `${rate}-${channels}_ScissorSound.wav`, `${tag} 匯出格式`);
    const gap = i.loudness[0].value + 20 * Math.log10(i.gains[0]) - i.loudness[1].value - 20 * Math.log10(i.gains[1]);
    check(Math.abs(gap) < 1e-6, `${tag} 前後音量差 ${gap}`);
    // 匯出的檔案和原生五款依序處理的結果比，多出的只有 24-bit 取整。
    const chain = await Chain.open(bytes, rate, channels, scene), gain = inputGain(i.known.value);
    let y = input.map(v => { const z = new Float32Array(v.length + chain.latency); z.set(v.map(s => s * gain)); return z; });
    ORDER.forEach((id, k) => { store(`${build}/tmp/in.f32`, y); y = native(chain.tools[k], id, rate, channels, {set: SCENES[scene][id]}).audio; });
    const d = difference(saved.out, y.map(v => v.slice(chain.latency)));
    worst = Math.max(worst, d.max);
    check(d.max <= limit.max_abs && !d.bad, `${tag} 和原生差 ${d.max}`);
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
      const at = await page.evaluate(() => tryit.place); await page.waitForTimeout(150);
      check(at === await page.evaluate(() => tryit.place), '暫停後還在走');
      await page.focus('#seek'); await page.keyboard.press('End');
      check(await page.evaluate(() => tryit.place) > 5.9, '鍵盤拉不到結尾');
    }
    check(page.outside.length === 1 && page.outside[0].startsWith('GET '), `多出連線 ${page.outside}`);
    await page.context().close();
  }
  notes.push(`5 組匯出檔和原生版最大差 ${worst.toExponential(2)}`);
  // 就算有人改壞程式想往外傳，瀏覽器也會擋。
  const page = await visit(); page.expected = true;
  const count = visits.length;
  const blocked = await page.evaluate(async () => { const r = []; for (const f of [() => fetch('/upload', {method: 'POST', body: 'x'}), () => new Promise((a, b) => { const q = new XMLHttpRequest(); q.onload = a; q.onerror = b; q.open('POST', '/upload'); q.send('x'); })]) try { await f(); r.push(false); } catch { r.push(true); } navigator.sendBeacon?.('/upload', 'x'); return r; });
  await page.waitForTimeout(300);
  check(blocked.every(Boolean) && visits.length === count, `上傳沒被擋住 ${visits.slice(count)}`);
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
    const got = await run(page, file, 'auto');
    check(got === want, `${file} 應該是 ${want}，結果 ${got}`);
    if (want) {
      check(await page.textContent('#alert') === LANGS['zh-TW'].errors[want] && await page.isVisible('#alert'), `${want} 沒有顯示說明`);
      await page.screenshot({path: `${shots}/錯誤-${want}-${name}.png`});
    } else if (!got) {
      const {out, rate} = await download(page), i = await info(page);
      check(out.every(v => v.every(Number.isFinite)) && out.some(v => v.some(s => Math.abs(s) > .01)), `${file} 匯出內容`);
      check([44100, 48000].includes(rate), `${file} 取樣率 ${rate}`);
      if (/voice\.m/.test(file)) check(rate === 44100, `${file} 取樣率沒保留`);
      check(Math.abs(20 * Math.log10(i.gains[0] / i.gains[1]) + i.loudness[0].value - i.loudness[1].value) < 1e-6, `${file} 音量`);
    }
    if (await page.isVisible('#change')) await page.click('#change');
  }
  await page.click('#demo'); await settled(page); await page.click('[data-scene=auto]'); await finish(page);
  check((await info(page)).rate === 44100, '示範歌聲');
  check(page.outside.length === 1, `多出連線 ${page.outside}`);
  await page.context().close();
  // 雙擊開啟
  const local = await visit({}, pathToFileURL(resolve(`${dist}/index.html`)).href);
  await local.click('#demo'); await settled(local); await local.click('[data-scene=thin]'); await finish(local);
  check(await local.evaluate(() => !!tryit.state.result), '雙擊開啟不能用');
  check(local.outside.every(u => u.startsWith('GET file:')), `雙擊開啟有連線 ${local.outside}`);
  await local.context().close();
}

if (part === 'looks') {
  const cut = page => page.evaluate(() => {
    const w = document.documentElement.clientWidth, out = [];
    if (document.documentElement.scrollWidth > w) out.push(`整頁寬 ${document.documentElement.scrollWidth} > ${w}`);
    for (const e of document.querySelectorAll('h1 *, h2, h3, p, b, button, a, summary, span')) {
      const r = e.getBoundingClientRect(), t = e.textContent.trim();
      if (!r.width || !t || e.closest('pre')) continue;
      if (r.left < -8 || r.right > w + 1) out.push(`超出畫面 ${t.slice(0, 20)} ${Math.round(r.left)}~${Math.round(r.right)}`);
      if (e.id !== 'name' && getComputedStyle(e).display !== 'inline' && (e.scrollWidth > e.clientWidth + 1 || !e.closest('h1,h2,h3,.ab,.scenes b') && e.scrollHeight > e.clientHeight + 6)) out.push(`文字被切 ${t.slice(0, 20)} ${e.scrollWidth}/${e.clientWidth} ${e.scrollHeight}/${e.clientHeight}`);
    }
    for (const b of document.querySelectorAll('button')) { const r = b.getBoundingClientRect(); if (r.width && r.height < 43.5) out.push(`按鈕太小 ${b.textContent} ${r.height}`); }
    const boxes = [...document.querySelectorAll('.scenes button, .crew li, .drop, .h-text')].map(e => [e, e.getBoundingClientRect()]).filter(([, r]) => r.width);
    for (const [a, p] of boxes) for (const [b, q] of boxes) if (a !== b && !a.contains(b) && !b.contains(a) && Math.min(p.right, q.right) - Math.max(p.left, q.left) > 8 && Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) > 8) out.push(`重疊 ${a.textContent.trim().slice(0, 10)} / ${b.textContent.trim().slice(0, 10)}`);
    return out;
  });
  for (const [size, options] of [['桌面', {viewport: {width: 1280, height: 800}}], ['手機', {viewport: {width: 375, height: 812}, deviceScaleFactor: 2, hasTouch: true, ...(name === 'firefox' ? {} : {isMobile: true})}]]) {
    const page = await visit({...options, reducedMotion: 'reduce'});
    for (const [id, table] of Object.entries(LANGS)) {
      const tag = `${size}-${table.name}`;
      if (await page.isVisible('#change')) await page.click('#change');
      await page.click(`#langs [lang="${id}"]`); await page.evaluate(() => Promise.all([...document.fonts].map(f => f.load())).then(() => {}));
      for (const p of await cut(page)) check(false, `${tag} 開頭 ${p}`);
      await page.evaluate(() => scrollTo(0, 0)); await page.screenshot({path: `${shots}/${tag}-1開頭.png`});
      await page.click('#demo'); await settled(page); await page.click('[data-scene=uneven]'); await finish(page);
      for (const p of await cut(page)) check(false, `${tag} 結果 ${p}`);
      await page.evaluate(() => scrollTo(0, 0)); await page.screenshot({path: `${shots}/${tag}-2完成.png`, fullPage: true});
      const used = await page.evaluate(() => [...document.fonts].filter(f => f.status === 'loaded').map(f => f.family.replaceAll('"', '')));
      check(used.length >= 2, `${tag} 字型沒載入 ${used}`);
    }
    await page.context().close();
  }
}

if (part === 'long') {
  const page = await visit(), file = wav('song.wav', voice(48000, 2, 240), 48000, 'pcm16');
  await page.setInputFiles('#file', file); await settled(page);
  await page.click('[data-scene=auto]');
  await page.waitForFunction(() => +document.querySelector('#bar').getAttribute('aria-valuenow') >= 30, null, {timeout: 60000, polling: 20});
  await page.screenshot({path: `${shots}/處理中-${name}.png`});
  await page.click('#cancel');
  check(await page.evaluate(() => !tryit.state.working && !tryit.state.result) && await page.textContent('#pickHint') === LANGS['zh-TW'].cancelled, '取消沒有生效');
  await page.evaluate(() => { window.gap = 0; let t = performance.now(); (function f() { const n = performance.now(); gap = Math.max(gap, n - t); t = n; window.beat = setTimeout(f, 4); })(); });
  await page.click('[data-scene=auto]'); await finish(page);
  const gap = await page.evaluate(() => (clearTimeout(beat), gap)), i = await info(page);
  check(i.written === 240 * 48000, '長歌長度');
  check(gap < 250, `畫面卡住 ${Math.round(gap)} 毫秒`);
  notes.push(`4 分鐘立體聲從按下到能聽 ${(i.ms / 1000).toFixed(1)} 秒，畫面最長停頓 ${Math.round(gap)} 毫秒`);
  await page.context().close();
}
await browser.close(); server.close();
check(visits.every(v => /^GET \/(\?lang=[\w-]+)?$/.test(v)), `伺服器收到其他請求 ${visits.filter(v => !/^GET \/\?/.test(v))}`);
const md = `### ${name} ${part}：${bad.length ? `不過 ${bad.length} 項` : '過'}\n${[...notes, ...bad.map(b => '不過：' + b)].map(v => `- ${v}`).join('\n')}\n`;
console.log(md);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
process.exit(bad.length ? 1 : 0);
