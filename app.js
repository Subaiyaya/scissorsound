'use strict'
/* 首發當天只改這裡：填入網址後，按鈕與文案會自動切換 */
const RELEASE = {
  github: 'https://github.com/Subaiyaya', // 首發後可換成總倉網址
  download: ''                            // 首發後填安裝檔網址，例如 https://github.com/…/releases/latest
}
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)]
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
let lang = 'zh'
const t = (zh, en) => lang === 'en' ? en : zh

/* ---------- 工具資料 ---------- */
const TOOLS = [
  ['daw', 'Cover Cooker', 'DAW', ['daw'], '#FFAD78', '#633B28', '放進伴奏、錄人聲、剪接、混音、匯出，一口鍋搞定。', 'Backing track in, vocal on top, mixed song out. One pot.', 'DAW：整首歌的工作桌', 'DAW: the desk your whole song sits on', 'App'],
  ['magnet', 'Pitch Magnet', 'Live Pitch', ['pitch'], '#A8DDF0', '#B3202C', '邊唱邊把走音吸回調上，直播也能掛。', 'Pulls you into key while you sing, live streams included.', '即時修音：聲音進來就修', 'Live pitch correction: fixed as it comes in', 'VST3'],
  ['pitch', 'Pitch Rescuer', 'Pitch', ['pitch'], '#92D8CC', '#C32B20', '丟救生圈，把走音的字一個一個撈回來。', 'Throws a lifebuoy to each drifting note.', '手動修音：錄完再慢慢修', 'Pitch editing: fix it after recording', 'VST3'],
  ['ess', 'Snake Silencer', 'De-ess', ['repair'], '#D9E976', '#195743', '夾住蛇嘴，刺耳的ㄙ、ㄘ就退後一步。', "Clips the snake's mouth so sharp S sounds back off.", 'De-esser：只壓齒音那一小段', 'De-esser: ducks only the sibilance', 'VST3'],
  ['click', 'Click Zapper', 'De-click', ['repair'], '#F7D737', '#16478C', '電蚊拍啪一下，嘴裡的口水音就沒了。', 'Swats the little mouth clicks between words.', 'De-click：修掉短促雜點', 'De-click: removes tiny ticks', 'VST3'],
  ['room', 'Room Shaver', 'De-reverb', ['repair', 'space'], '#A9E4D7', '#15566A', '房間回音拖太長，用刮鬍刀刮短。', 'Shaves the echoey room off the end of your words.', 'De-reverb：把殘響變短', "De-reverb: shortens the room's tail", 'VST3'],
  ['ride', 'Volume Babysitter', 'Vocal Rider', ['dyn'], '#FFDB96', '#125561', '忽大忽小的句子，保母幫你扶穩。', 'Rocks quiet and loud phrases to a steady level.', 'Vocal rider：自動推音量推桿', 'Vocal rider: moves the fader for you', 'VST3'],
  ['glue', 'Vocal Squeezer', 'Comp', ['dyn'], '#FFCB58', '#A23E0B', '把突然衝出來的字，榨回整句裡。', 'Presses shouty syllables back into the line.', 'Compressor：大聲的壓小，整體更穩', 'Compressor: turns the loud bits down', 'VST3'],
  ['eq', 'Tone Barber', 'EQ', ['dyn'], '#9CDCC8', '#1F3F62', '聲音悶、尖、鼻音重？修一下瀏海。', 'Muddy, harsh or nasal? Give it a trim.', 'EQ：調整高中低頻的多寡', 'EQ: more or less of each frequency', 'VST3'],
  ['space', 'Space Inflater', 'Reverb', ['space'], '#BADAF2', '#453B76', '幫乾巴巴的歌聲打氣，撐出一座教堂。', 'Pumps a room, or a cathedral, around a dry vocal.', 'Reverb：聲音在空間裡的餘韻', 'Reverb: the sound of a space', 'VST3'],
  ['push', 'Loudness Bouncer', 'Limiter', ['dyn'], '#F4CC60', '#79203F', '門口保全，超過音量上限的一律擋下。', 'Stands at the door. Nothing louder than the limit gets out.', 'Limiter：最後一關，防止爆音', 'Limiter: last stop before clipping', 'VST3'],
  ['noise', 'Hiss Hunter', 'Denoise', ['repair'], '#F0BD56', '#354D28', '拿捕蟲網，把冷氣聲和底噪撈走。', 'Nets the fan noise and hiss behind your voice.', 'Denoise：學會雜音長相，再扣掉', 'Denoise: learns the noise, then subtracts it', 'App'],
  ['air', 'Air Restorer', 'Hi-Freq Restore', ['repair'], '#EBF6FC', '#204F93', '伴奏被切掉的高音，用推估的方式補回來。', 'Rebuilds the highs that streaming cut from a track.', '高頻修復：補回被截掉的高音', 'High-frequency restoration above the cutoff', 'App', 'MIT']
].map(([id, name, code, cat, c, k, zh, en, nz, ne, kind, lic]) => ({ id, name, code, cat, c, k, zh, en, nz, ne, kind, lic: lic || 'AGPLv3' }))
const CATS = [['all', '全部', 'All'], ['repair', '修復', 'Repair'], ['dyn', '動態與音色', 'Dynamics & tone'], ['space', '空間', 'Space'], ['pitch', '修音', 'Pitch'], ['daw', 'DAW', 'DAW']]
let cat = 'all'

function drawWall() {
  $('#tabs').innerHTML = CATS.map(([id, zh, en]) => `<button type="button" data-cat="${id}" aria-pressed="${id === cat}">${t(zh, en)}</button>`).join('')
  const list = TOOLS.filter(x => cat === 'all' || x.cat.includes(cat))
  $('#cards').innerHTML = list.map(x => {
    const [a, b] = x.name.split(' ')
    const art = x.id === 'air' ? '<img class="cloudy" src="assets/art/cloud-a.webp" alt="" width="420" height="200" loading="lazy">' : `<img src="assets/art/${x.id}.svg" alt="" width="360" height="360" loading="lazy">`
    const tag = x.id === 'air' ? t('已公開', 'Out now') : x.id === 'noise' ? t('第二波', 'Second wave') : ''
    return `<li class="card id-${x.id}" style="--c:${x.c};--k:${x.k}"><div class="pic">${art}${tag ? `<em>${tag}</em>` : ''}</div>
      <div class="txt"><h3 class="mark"><span>${a}</span> <span>${b}</span></h3><p class="code">${x.name} (${x.code})</p><p class="say">${t(x.zh, x.en)}</p><p class="hand">${t(x.nz, x.ne)}</p><p class="meta"><span>${x.kind === 'App' ? t('獨立程式', 'Standalone app') : 'VST3'}</span><span>${x.lic}</span></p></div></li>`
  }).join('') + (cat === 'all' ? `<li class="card yours"><div class="txt"><p class="q">?</p><h3>${t('下一張，你來剪', 'Cut the next one')}</h3><p class="say">${t('想到好笑又好用的工具？跟我說。', 'Got a funny, useful idea for a tool? Tell me.')}</p><a class="btn" href="${RELEASE.github}" rel="noopener">GitHub</a></div></li>` : '')
  $('#found').textContent = t(`顯示 ${list.length} 款`, `${list.length} tools shown`)
}
$('#tabs').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return
  cat = b.dataset.cat; drawWall(); $(`[data-cat=${cat}]`).focus()
})

/* ---------- 貼貼看：無聲波形示意 ---------- */
const FIX = [
  ['click', 30, 4, '啪！口水音沒了。行話叫 De-click。', 'Zap! Mouth clicks gone. The pros call it de-clicking.', '口水音', 'Mouth clicks'],
  ['ess', 47, 58, '蛇閉嘴了。刺耳的齒音變小，行話叫 De-essing。', "Snake silenced. Softer S sounds. That's de-essing.", '刺耳齒音', 'Harsh S'],
  ['room', 69, 60, '尾巴刮短了。房間回音變少，行話叫 De-reverb。', "Tail shaved. Less room echo. That's de-reverb.", '房間回音', 'Room echo'],
  ['ride', 13, 56, '句子站齊了。自動推音量，行話叫 Vocal riding。', 'Phrases lined up. Riding the fader, automatically.', '忽大忽小', 'Uneven lines'],
  ['glue', 57, 4, '凸出來的字被榨平了。這就是壓縮 Compression。', 'Loud words squeezed in. You just used compression.', '爆衝的字', 'Shouty words'],
  ['push', 85, 5, '保全守住上限。最後一關叫 Limiter，防爆音。', "Nothing gets past the door. That's a limiter.", '超過上限', 'Too loud']
]
const on = new Set(); let last = ''
const cv = $('#wave'), N = 170
const rnd = (s => () => (s = s * 16807 % 2147483647) / 2147483647)(113)
const PH = [[4, 34, .36], [42, 70, .8], [78, 112, .5], [122, 158, .9]]
const bars = Array.from({ length: N }, (_, i) => {
  const b = { v: .025 + rnd() * .02, loud: 1, tail: 0, ess: 0, click: 0, j: .62 + rnd() * .38 }
  PH.forEach(([s, e, l], n) => {
    if (i >= s && i <= e) { const x = (i - s) / (e - s); b.v = (.5 + .5 * Math.abs(Math.sin(x * Math.PI * (3 + n % 2)))) * Math.min(1, x * 9, (1 - x) * 7 + .15) * b.j; b.loud = l }
    const d = i - e; if (d > 0 && d < 11 && i < (PH[n + 1]?.[0] ?? N)) b.tail = Math.max(b.tail, l * .5 * Math.exp(-d / 5) * b.j)
  })
  if ([1, 38, 54, 75, 117].includes(i)) b.click = .72
  if ((i > 78 && i < 86) || (i > 24 && i < 29)) b.ess = .82 * b.j
  return b
})
function goal() {
  return bars.map(b => {
    let l = b.loud, bad = 0
    if (on.has('ride') && l !== 1) l = .62
    let v = b.v * (b.loud === 1 ? 1 : l * 1.12)
    if (b.loud !== 1 && !on.has('ride') && b.loud < .4) bad = Math.max(bad, .0)
    if (v > .55) { if (on.has('glue')) v = .55 + (v - .55) * .25; else if (v > .68) bad = 1 }
    if (b.tail) { if (on.has('room')) v = Math.max(v, b.tail * .12); else { v = Math.max(v, b.tail); bad = 1 } }
    if (b.ess) { if (on.has('ess')) v = Math.min(v, .34); else { v = Math.max(v, b.ess); bad = 1 } }
    if (b.click) { if (!on.has('click')) { v = b.click; bad = 1 } }
    if (on.has('push')) v = Math.min(v, .7)
    return [v, bad]
  })
}
let cur = goal(), raf = 0
function paint() {
  const w = cv.clientWidth, h = cv.clientHeight, r = Math.min(2, devicePixelRatio || 1)
  if (!w) return
  if (cv.width !== Math.round(w * r)) { cv.width = Math.round(w * r) } if (cv.height !== Math.round(h * r)) cv.height = Math.round(h * r)
  const g = cv.getContext('2d'); g.setTransform(r, 0, 0, r, 0, 0); g.clearRect(0, 0, w, h)
  const mid = h / 2, H = h * .47, step = w / N
  g.strokeStyle = '#19181522'; g.lineWidth = 1; g.beginPath()
  for (let y = mid % 20; y < h; y += 20) { g.moveTo(0, y); g.lineTo(w, y) } g.stroke()
  g.setLineDash([9, 7]); g.lineWidth = 2; g.strokeStyle = on.has('push') ? '#79203F' : '#79203F66'; g.beginPath()
  for (const s of [-1, 1]) { g.moveTo(0, mid + s * H * .72); g.lineTo(w, mid + s * H * .72) } g.stroke(); g.setLineDash([])
  cur.forEach(([v, bad], i) => {
    g.fillStyle = bad > .5 ? '#C32B20' : '#191815'
    const k = v * H; g.fillRect(i * step + step * .16, mid - k, Math.max(1.2, step * .66), k * 2)
  })
}
function move() {
  const to = goal(), from = cur, t0 = performance.now(); cancelAnimationFrame(raf)
  if (calm) { cur = to; return paint() }
  const f = n => { const p = Math.min(1, Math.max(0, (n - t0) / 380)), e = 1 - (1 - p) ** 4; cur = to.map((x, i) => [from[i][0] + (x[0] - from[i][0]) * e, p > .3 ? x[1] : from[i][1]]); paint(); if (p < 1) raf = requestAnimationFrame(f) }
  raf = requestAnimationFrame(f)
}
function drawKit() {
  $('#kit').innerHTML = FIX.map(([id, , , , , zh, en]) => `<button type="button" data-fix="${id}" aria-pressed="${on.has(id)}"><img src="assets/art/${id}.svg" alt="" width="360" height="360"><b>${TOOLS.find(x => x.id === id).name}</b><span>${t(zh, en)}</span></button>`).join('')
}
function kitState() {
  $$('#kit button').forEach(b => b.setAttribute('aria-pressed', on.has(b.dataset.fix)))
  const box = $('#stuck')
  FIX.forEach(([id, x, y], i) => {
    const old = box.querySelector(`[data-s=${id}]`)
    if (on.has(id) && !old) box.insertAdjacentHTML('beforeend', `<img data-s="${id}" src="assets/art/${id}.svg" alt="" style="left:${x}%;top:${y}%;--r:${[-9, 7, -5, 10, -7, 8][i]}deg">`)
    if (!on.has(id) && old) old.remove()
  })
  const f = FIX.find(x => x[0] === last)
  $('#note').textContent = on.size === 6 ? t('六張全貼上，這就是一條完整的人聲效果鏈！', "All six on. That's a full vocal chain. You just mixed!") : f && on.has(last) ? t(f[3], f[4]) : t('紅色的都是毛病。先從電蚊拍開始？', 'Red means trouble. Start with the bug zapper?')
  $('#all').textContent = on.size === 6 ? t('全部撕掉重來', 'Rip it all off') : t('懶得選，全貼上', 'Too lazy, stick them all')
  $('#count').textContent = t(`貼了 ${on.size}／6 張`, `${on.size} of 6 on`)
}
$('#kit').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; const id = b.dataset.fix; on.has(id) ? on.delete(id) : on.add(id); last = id; kitState(); move() })
$('#all').addEventListener('click', () => { if (on.size === 6) on.clear(); else FIX.forEach(x => on.add(x[0])); last = ''; kitState(); move() })
new ResizeObserver(paint).observe(cv)

/* ---------- 吸力示意 ---------- */
const NOTES = [[40, 200, 3], [215, 330, 5], [345, 520, 6], [535, 650, 4], [665, 860, 2]]
const Y = n => 222 - n * 28
function pull() {
  const f = $('#force').value / 100
  let s = ''
  for (let i = 0; i < 8; i++) s += `<path d="M0 ${Y(i)}H900" stroke="#19181526"/>`
  NOTES.forEach(([a, b, n]) => s += `<rect x="${a}" y="${Y(n) - 13}" width="${b - a}" height="26" fill="#A8DDF0" stroke="#191815" stroke-width="2"/>`)
  let raw = '', fix = ''
  const at = x => { let k = NOTES.findIndex(n => x <= n[1]); if (k < 0) k = NOTES.length - 1; const [a, b, n] = NOTES[k], p = Math.max(0, x - a), prev = NOTES[k - 1]?.[2] ?? n - 1
    const off = [.75, -.6, .55, -.8, .6][k], vib = Math.sin(x / 9) * .28 * Math.min(1, p / 70)
    const slide = Math.exp(-p / 22), sung = n + (prev - n) * slide + off * (1 - slide) + vib
    const fast = Math.exp(-p / (26 * (1.02 - f)))
    return [sung, n + (sung - n) * (1 - f) + (prev - n) * fast * f * .3 * (1 - f)] }
  for (let x = 40; x <= 860; x += 3) { const [q, w] = at(x), c = x === 40 ? 'M' : 'L'; raw += `${c}${x} ${Y(q).toFixed(1)}`; fix += `${c}${x} ${Y(w).toFixed(1)}` }
  $('#pitch').innerHTML = s + `<path d="${raw}" fill="none" stroke="#191815" stroke-width="2.5" stroke-dasharray="3 6" stroke-linecap="round"/><path d="${fix}" fill="none" stroke="#C32B20" stroke-width="6" stroke-linejoin="round" stroke-linecap="round"/>`
  $('#forceNote').textContent = f < .15 ? t('虛線是你唱的，紅線是修過的。現在幾乎沒修。', 'Dashed: what you sang. Red: the fix. Barely touching it.') : f < .8 ? t('虛線是你唱的，紅線是修過的。抖音還留著。', 'Dashed: what you sang. Red: the fix. Vibrato survives.') : t('紅線變直角了，就是那種電音硬修的聲音。', 'Red goes square. Hello, robot voice.')
}
$('#force').addEventListener('input', pull)

/* ---------- 試聽：按下才載入，不會自動播放 ---------- */
let ctx, nodes, master, playing = false, side = 'before', began = 0, busy = false, msg = ''
const LEN = 7.9
function deckState() {
  $('#playBtn').textContent = busy ? t('載入中', 'Loading') : playing ? t('停止', 'Stop') : t('播放試聽', 'Play')
  $('#playBtn').setAttribute('aria-pressed', playing)
  $('#bBtn').setAttribute('aria-pressed', side === 'before'); $('#aBtn').setAttribute('aria-pressed', side === 'after')
  $('.deck').classList.toggle('after', side === 'after')
  $('#playMsg').textContent = msg === 'err' ? t('音檔載入失敗，請重新整理再試。', 'Could not load the audio. Please reload.') : side === 'after' ? t('紅點就是補回來的高音。', 'The red dots are the highs that came back.') : t('15 kHz 以上空空的。', 'Nothing above 15 kHz.')
}
const loadClips = () => window.AIR_CLIPS ? Promise.resolve() : new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'assets/audio/air.js'; s.onload = ok; s.onerror = () => { s.remove(); no() }; document.head.append(s) })
function fade(p, v) { const n = ctx.currentTime; p.cancelScheduledValues(n); p.setTargetAtTime(v, n, .006) }
function stop() { if (!playing) return; playing = false; fade(master.gain, 0); nodes.forEach(n => n.src.stop(ctx.currentTime + .06)); $('#head').style.opacity = 0; deckState() }
async function start() {
  if (busy) return
  busy = true; msg = ''; deckState()
  try {
    ctx ||= new AudioContext(); await ctx.resume(); await loadClips()
    if (!nodes) {
      master = ctx.createGain(); master.gain.value = 0; master.connect(ctx.destination)
      nodes = await Promise.all(['before', 'after'].map(async id => { const buf = await ctx.decodeAudioData(Uint8Array.from(atob(window.AIR_CLIPS[id]), c => c.charCodeAt(0)).buffer); const g = ctx.createGain(); g.connect(master); return { id, buf, g } }))
    }
    const at = ctx.currentTime + .08
    nodes.forEach(n => { n.src = ctx.createBufferSource(); n.src.buffer = n.buf; n.src.loop = true; n.src.loopStart = .05; n.src.loopEnd = .05 + LEN; n.src.connect(n.g); n.g.gain.value = +(n.id === side); n.src.start(at, .05) })
    began = at; playing = true; fade(master.gain, .8); requestAnimationFrame(tick)
  } catch { msg = 'err' }
  busy = false; deckState()
}
function tick() { if (!playing) return; const h = $('#head'); h.style.opacity = 1; h.style.left = Math.max(0, (ctx.currentTime - began) % LEN / LEN * 100) + '%'; requestAnimationFrame(tick) }
function pick(s) { side = s; if (playing) nodes.forEach(n => fade(n.g.gain, +(n.id === s))); deckState() }
$('#playBtn').addEventListener('click', () => playing ? stop() : start())
$('#bBtn').addEventListener('click', () => pick('before')); $('#aBtn').addEventListener('click', () => pick('after'))
document.addEventListener('visibilitychange', () => document.hidden && stop())

/* ---------- 雙語 ---------- */
const META = { zh: [document.title, $('meta[name=description]').content], en: ["ScissorSound | Can't mix? Sing anyway.", '13 free, open-source vocal tools for recording, pitch and mixing. Every tool is a collage you can read. Made by Subaiyaya.'] }
const PAIRS = [['en', el => el.innerHTML, (el, v) => el.innerHTML = v], ...['label:aria-label', 'alt:alt', 'src:src'].map(p => { const [k, a] = p.split(':'); return ['en-' + k, el => el.getAttribute(a), (el, v) => el.setAttribute(a, v)] })]
const swaps = PAIRS.flatMap(([k, get, set]) => $$(`[data-${k}]`).map(el => ({ el, set, zh: get(el), en: el.getAttribute('data-' + k) })))
function setLang(l, save) {
  lang = l; document.documentElement.lang = l === 'en' ? 'en' : 'zh-Hant-TW'; document.documentElement.dataset.lang = l
  swaps.forEach(s => s.set(s.el, s[l])); [document.title] = META[l]; $('meta[name=description]').content = META[l][1]
  $$('.lang button').forEach(b => b.setAttribute('aria-pressed', b.dataset.set === l))
  if (RELEASE.download) { $('[data-release=soon]').textContent = t('Cover Cooker 加十款 VST3，一個安裝檔裝好。', 'Cover Cooker and ten VST3 tools in one installer.'); $('[data-link=download]').textContent = t('下載安裝檔', 'Download installer') }
  drawWall(); drawKit(); kitState(); pull(); deckState()
  if (save) try { localStorage.setItem('ss-lang', l) } catch { }
}
$$('.lang button').forEach(b => b.addEventListener('click', () => setLang(b.dataset.set, true)))
$('[data-link=github]').href = RELEASE.github
$('[data-link=download]').href = RELEASE.download || RELEASE.github
let saved; try { saved = localStorage.getItem('ss-lang') } catch { }
const asked = new URLSearchParams(location.search).get('lang')
setLang(['zh', 'en'].find(l => l === asked) || ['zh', 'en'].find(l => l === saved) || (/^zh/i.test(navigator.language) ? 'zh' : 'en'))
