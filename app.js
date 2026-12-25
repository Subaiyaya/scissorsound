'use strict'
const RELEASE = {
  github: 'https://github.com/Subaiyaya/scissorsound',
  download: 'https://github.com/Subaiyaya/scissorsound/releases/tag/v1.1.0'
}
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)]
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
let lang = 'zh'
const t = (zh, en) => lang === 'en' ? en : zh

/* ---------- 工具資料 ---------- */
const TOOLS = [
  ['daw', 'Cover Cooker', 'DAW', ['daw'], '#FFAD78', '#633B28', '放伴奏、錄人聲、剪一剪、混完匯出。錄翻唱夠用了。', 'Add a backing track, record, cut, mix, export. Enough for a cover.', 'DAW，錄音跟混音用的軟體', 'DAW, the app you record and mix in', 'App'],
  ['magnet', 'Pitch Magnet', 'Live Pitch', ['pitch'], '#A8DDF0', '#B3202C', '邊唱邊修，走音會被吸回調上。開直播也可以掛。', 'Fixes your pitch while you sing. You can use it for streaming too.', '即時修音，唱的當下就修', 'Live pitch correction', 'VST3'],
  ['pitch', 'Pitch Rescuer', 'Pitch', ['pitch'], '#92D8CC', '#C32B20', '錄完才發現有幾個字走音，用這個一個一個拉回來。', 'You already recorded it and a few notes are off. Drag them back one by one.', '手動修音，錄完再修', 'Pitch editing, after recording', 'VST3'],
  ['ess', 'Snake Silencer', 'De-ess', ['repair'], '#D9E976', '#195743', 'ㄙ、ㄘ太刺耳的時候用。蛇嘴夾起來就沒那麼嘶了。', "For S sounds that stab your ears. Clip the snake's mouth and it hisses less.", 'De-esser，只壓齒音', 'De-esser, only touches S sounds', 'VST3'],
  ['click', 'Click Zapper', 'De-click', ['repair'], '#F7D737', '#16478C', '麥克風靠太近，嘴巴的啪搭聲都錄進去了。電它。', 'The mic was too close and caught every mouth click. Zap them.', 'De-click，去掉短短的雜音', 'De-click, removes tiny ticks', 'VST3'],
  ['room', 'Room Shaver', 'De-reverb', ['repair', 'space'], '#A9E4D7', '#15566A', '房間沒做吸音，錄起來空空的。把回音刮短一點。', 'Bare room, echoey recording. This shaves the echo down a bit.', 'De-reverb，把殘響弄短', 'De-reverb, less room sound', 'VST3'],
  ['ride', 'Volume Babysitter', 'Vocal Rider', ['dyn'], '#FFDB96', '#125561', '有幾句太小聲，有幾句又很大聲。它會幫你推音量。', 'Some lines are too quiet, some too loud. It rides the volume for you.', 'Vocal rider，自動推音量', 'Vocal rider, an automatic fader', 'VST3'],
  ['glue', 'Vocal Squeezer', 'Comp', ['dyn'], '#FFCB58', '#A23E0B', '有些字會突然衝出來，把它榨回去。', 'A word jumped out way too loud. Squeeze it back in.', 'Compressor，大聲的壓下來', 'Compressor, turns loud parts down', 'VST3'],
  ['eq', 'Tone Barber', 'EQ', ['dyn'], '#9CDCC8', '#1F3F62', '聲音悶悶的、太尖，或是鼻音很重，就修掉一點。', 'Muddy, too sharp, kind of nasal. Trim a bit off.', 'EQ，調高中低頻', 'EQ, lows, mids and highs', 'VST3'],
  ['space', 'Space Inflater', 'Reverb', ['space'], '#BADAF2', '#453B76', '人聲太乾，放進歌裡會很突兀。加一點空間，開大就變教堂。', 'Dry vocals stick out of a song. Add some space, or crank it into a cathedral.', 'Reverb，就是殘響', 'Reverb', 'VST3'],
  ['push', 'Loudness Bouncer', 'Limiter', ['dyn'], '#F4CC60', '#79203F', '放在最後面，擋住太大聲的地方，不然會爆音。', "Goes last. Holds back the loud peaks so it doesn't clip.", 'Limiter，音量的天花板', 'Limiter, a ceiling for volume', 'VST3'],
  ['noise', 'Hiss Hunter', 'Denoise', ['repair'], '#F0BD56', '#354D28', '冷氣聲、電腦風扇、底噪，拿網子撈一撈。', 'AC, computer fans, background hiss. Scoop it out.', 'Denoise，就是降噪', 'Denoise', 'App'],
  ['air', 'Air Restorer', 'Hi-Freq Restore', ['repair'], '#EBF6FC', '#204F93', '伴奏悶悶的，因為高音被切掉了。用這個補。', 'For backing tracks that sound dull because the highs got cut.', '補高頻，用猜的', 'Adds highs back by guessing', 'App', 'MIT']
].map(([id, name, code, cat, c, k, zh, en, nz, ne, kind, lic]) => ({ id, name, code, cat, c, k, zh, en, nz, ne, kind, lic: lic || 'AGPLv3' }))
const CATS = [['all', '全部', 'All'], ['repair', '修復', 'Repair'], ['dyn', '動態與音色', 'Dynamics & tone'], ['space', '空間', 'Space'], ['pitch', '修音', 'Pitch'], ['daw', 'DAW', 'DAW']]
let cat = 'all'

function drawWall() {
  $('#tabs').innerHTML = CATS.map(([id, zh, en]) => `<button type="button" data-cat="${id}" aria-pressed="${id === cat}">${t(zh, en)}</button>`).join('')
  const list = TOOLS.filter(x => cat === 'all' || x.cat.includes(cat))
  $('#cards').innerHTML = list.map(x => {
    const [a, b] = x.name.split(' ')
    const art = x.id === 'air' ? '<img class="cloudy" src="assets/art/cloud-a.webp" alt="" width="420" height="200" loading="lazy">' : `<img src="assets/art/${x.id}.svg" alt="" width="360" height="360" loading="lazy">`
    const tag = x.id === 'air' ? t('可下載', 'Out now') : x.id === 'noise' ? t('晚一點', 'Later') : 'v1.1.0'
    return `<li class="card id-${x.id}" style="--c:${x.c};--k:${x.k}"><div class="pic">${art}${tag ? `<em>${tag}</em>` : ''}</div>
      <div class="txt"><h3 class="mark"><span>${a}</span> <span>${b}</span></h3><p class="code">${x.name} (${x.code})</p><p class="say">${t(x.zh, x.en)}</p><p class="hand">${t(x.nz, x.ne)}</p><p class="meta"><span>${x.kind === 'App' ? t('獨立程式', 'Standalone app') : 'VST3'}</span><span>${x.id === 'noise' ? t('預告', 'Preview') : x.lic}</span></p></div></li>`
  }).join('') + (cat === 'all' ? `<li class="card yours"><div class="txt"><p class="q">?</p><h3>${t('還缺什麼？', 'Missing something?')}</h3><p class="say">${t('有想到什麼奇怪的工具，可以到 GitHub 留言。', 'Got a weird idea for a tool? Leave me a note on GitHub.')}</p><a class="btn" href="${RELEASE.github}" rel="noopener">GitHub</a></div></li>` : '')
  $('#found').textContent = t(`顯示 ${list.length} 款`, `${list.length} tools shown`)
}
$('#tabs').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return
  cat = b.dataset.cat; drawWall(); $(`[data-cat=${cat}]`).focus()
})

/* ---------- 貼貼看：無聲波形示意 ---------- */
const FIX = [
  ['click', 30, 4, '口水音沒了。這個叫 De-click。', "Mouth clicks gone. That one's called de-click.", '口水音', 'Mouth clicks'],
  ['ess', 47, 58, '齒音沒那麼刺了。這個叫 De-ess。', "The S sounds hurt less now. That's de-essing.", '齒音很刺', 'Harsh S'],
  ['room', 69, 60, '尾巴變短，比較不像在浴室錄的。這叫 De-reverb。', "Shorter tail, less like a bathroom. That's de-reverb.", '房間回音', 'Room echo'],
  ['ride', 13, 56, '每句差不多大聲了。這叫 Vocal riding，本來要自己用手推。', "Lines are about even now. That's vocal riding. People do it by hand.", '忽大忽小', 'Uneven lines'],
  ['glue', 57, 4, '突然很大聲的字被壓下來了。這就是壓縮。', "The loud words got pushed down. That's compression.", '突然很大聲', 'Sudden loud bits'],
  ['push', 85, 5, '最大聲就到這條線。這個叫 Limiter。', "Nothing goes past that line. That's a limiter.", '快爆音了', 'About to clip']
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
  $('#note').textContent = on.size === 6 ? t('六個都貼了。混人聲大概就是在弄這些。', "That's all six. Mixing vocals is mostly this stuff.") : f && on.has(last) ? t(f[3], f[4]) : t('紅色就是有問題的地方。隨便挑一張貼。', 'Red bits are the problems. Pick any sticker.')
  $('#all').textContent = on.size === 6 ? t('撕掉重來', 'Peel them all off') : t('懶得選，全部貼', 'Just stick them all on')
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
  $('#forceNote').textContent = f < .15 ? t('虛線是你唱的，紅線是修過的。這樣幾乎沒動到。', "Dashed is you, red is corrected. It's barely doing anything.") : f < .8 ? t('虛線是你唱的，紅線是修過的。抖音還在。', "Dashed is you, red is corrected. Your vibrato's still there.") : t('紅線變成一格一格，就是那種很電的聲音。', "Now it jumps straight from note to note. That's the robot sound.")
}
$('#force').addEventListener('input', pull)

/* ---------- 試聽：按下才載入，不會自動播放 ---------- */
let ctx, nodes, master, playing = false, side = 'before', began = 0, busy = false, msg = ''
const LEN = 7.9
function deckState() {
  $('#playBtn').textContent = busy ? t('載入中', 'Loading') : playing ? t('停止', 'Stop') : t('播放', 'Play')
  $('#playBtn').setAttribute('aria-pressed', playing)
  $('#bBtn').setAttribute('aria-pressed', side === 'before'); $('#aBtn').setAttribute('aria-pressed', side === 'after')
  $('.deck').classList.toggle('after', side === 'after')
  $('#playMsg').textContent = msg === 'err' ? t('音檔載不進來，重新整理看看。', "The audio didn't load. Try refreshing.") : side === 'after' ? t('紅點是補回來的部分。', 'The red dots are what got added back.') : t('15 kHz 以上是空的。', 'Empty above 15 kHz.')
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
const META = { zh: [document.title, $('meta[name=description]').content], en: ["ScissorSound | Free vocal tools by Subaiyaya", "I got sick of plug-in subscriptions and knobs I couldn't make sense of, so I made my own tools for mixing covers. 13 of them, free and open source."] }
const PAIRS = [['en', el => el.innerHTML, (el, v) => el.innerHTML = v], ...['label:aria-label', 'alt:alt', 'src:src'].map(p => { const [k, a] = p.split(':'); return ['en-' + k, el => el.getAttribute(a), (el, v) => el.setAttribute(a, v)] })]
const swaps = PAIRS.flatMap(([k, get, set]) => $$(`[data-${k}]`).map(el => ({ el, set, zh: get(el), en: el.getAttribute('data-' + k) })))
function setLang(l, save) {
  lang = l; document.documentElement.lang = l === 'en' ? 'en' : 'zh-Hant-TW'; document.documentElement.dataset.lang = l
  swaps.forEach(s => s.set(s.el, s[l])); [document.title] = META[l]; $('meta[name=description]').content = META[l][1]
  $$('.lang button').forEach(b => b.setAttribute('aria-pressed', b.dataset.set === l))
  drawWall(); drawKit(); kitState(); pull(); deckState()
  if (save) try { localStorage.setItem('ss-lang', l) } catch { }
}
$$('.lang button').forEach(b => b.addEventListener('click', () => setLang(b.dataset.set, true)))
$('[data-link=github]').href = RELEASE.github
$('[data-link=download]').href = RELEASE.download || RELEASE.github
$('[data-link=star]').href = RELEASE.github
let saved; try { saved = localStorage.getItem('ss-lang') } catch { }
const params = new URLSearchParams(location.search)
const asked = params.get('lang')
setLang(['zh', 'en'].find(l => l === asked) || ['zh', 'en'].find(l => l === saved) || (/^zh/i.test(navigator.language) ? 'zh' : 'en'))

/* ---------- GitHub 按星星彈窗（零追蹤、低摩擦） ---------- */
;(function initStarModal() {
  const dialog = $('#starModal')
  const card = dialog?.querySelector('.star-card')
  const fab = $('#starFab')
  const goBtn = $('#starGo')
  const laterBtn = $('#starLater')
  const closeBtn = $('#starClose')
  const doneBtn = $('#starDone')
  if (!dialog || !card || !fab) return

  const STORE_KEY = 'ss-star-v1'
  const COOLDOWN_MS = 14 * 24 * 60 * 60 * 1000
  const DOWNLOAD_DELAY_MS = 1200
  const DWELL_MS = 25000
  const SCROLL_RATIO = 0.55

  let autoShown = false
  let reachedDepth = false
  let downloadTimer = 0
  let dwellTimer = 0
  let autoCloseTimer = 0
  let supportsDisplayTransition
  const enteredAt = Date.now()

  function readStore() {
    try {
      const raw = localStorage.getItem(STORE_KEY)
      return raw ? JSON.parse(raw) : null
    } catch { return null }
  }
  function writeStore(state) {
    try {
      const prev = readStore()
      if (prev?.state === 'starred' && state !== 'starred') return
      localStorage.setItem(STORE_KEY, JSON.stringify({ state, at: Date.now() }))
    } catch { }
  }
  function canAutoShow() {
    if (autoShown) return false
    const s = readStore()
    if (!s) return true
    if (s.state === 'starred') return false
    if (s.state === 'dismissed' && Date.now() - (s.at || 0) < COOLDOWN_MS) return false
    return true
  }
  function syncFab() {
    const starred = readStore()?.state === 'starred'
    fab.classList.toggle('is-starred', starred)
  }

  function canTransitionDisplay() {
    if (supportsDisplayTransition !== undefined) return supportsDisplayTransition
    if (!window.CSS?.supports?.('transition-behavior', 'allow-discrete') || !document.body) return false
    const probe = document.createElement('div')
    probe.style.cssText = 'transition: display 1s allow-discrete !important; display: block;'
    document.body.appendChild(probe)
    getComputedStyle(probe).display
    probe.style.display = 'none'
    supportsDisplayTransition = getComputedStyle(probe).display === 'block'
    probe.remove()
    return supportsDisplayTransition
  }
  function supportsTopLayerExit() {
    return Boolean(window.CSS?.supports?.('overlay', 'auto') && canTransitionDisplay())
  }
  async function closeModal() {
    clearTimeout(autoCloseTimer)
    if (!dialog.open) return
    if (!calm && !supportsTopLayerExit()) {
      dialog.setAttribute('data-closing', '')
      const anims = dialog.getAnimations({ subtree: true })
      if (anims.length) {
        await Promise.race([
          Promise.allSettled(anims.map(a => a.finished)),
          new Promise(r => setTimeout(r, 400))
        ])
      }
      if (!dialog.hasAttribute('data-closing')) return
      dialog.removeAttribute('data-closing')
    }
    if (dialog.open) dialog.close()
  }

  function openModal({ manual = false } = {}) {
    clearTimeout(autoCloseTimer)
    if (dialog.open) return
    dialog.removeAttribute('data-closing')
    dialog.dataset.state = 'ask'
    if (!manual) {
      autoShown = true
      clearTimeout(downloadTimer)
      clearTimeout(dwellTimer)
    }
    dialog.showModal()
  }

  // Backdrop click light-dismiss (covers card padding and browsers without closedby)
  const isOutsideCard = e => {
    const r = card.getBoundingClientRect()
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom
  }
  let pressedOutside = false
  dialog.addEventListener('pointerdown', e => { pressedOutside = isOutsideCard(e) })
  dialog.addEventListener('pointerup', e => {
    if (pressedOutside && isOutsideCard(e)) closeModal()
    pressedOutside = false
  })

  dialog.addEventListener('cancel', e => {
    if (!calm && !supportsTopLayerExit()) {
      e.preventDefault()
      closeModal()
    }
  })

  dialog.addEventListener('close', () => {
    clearTimeout(autoCloseTimer)
    dialog.removeAttribute('data-closing')
    if (dialog.dataset.state !== 'thanks') writeStore('dismissed')
    dialog.returnValue = ''
    syncFab()
  })

  closeBtn?.addEventListener('click', () => closeModal())
  laterBtn?.addEventListener('click', () => closeModal())
  doneBtn?.addEventListener('click', () => closeModal())

  goBtn?.addEventListener('click', () => {
    autoShown = true
    writeStore('starred')
    syncFab()
    dialog.dataset.state = 'thanks'
    doneBtn?.focus()
    clearTimeout(autoCloseTimer)
    autoCloseTimer = setTimeout(() => closeModal(), 2600)
  })

  fab.addEventListener('click', () => openModal({ manual: true }))

  // 高意願觸發：點擊下載按鈕後 1.2 秒溫柔彈出
  $$('[data-star-trigger=download]').forEach(el => {
    el.addEventListener('click', () => {
      if (!canAutoShow() || dialog.open) return
      clearTimeout(downloadTimer)
      downloadTimer = setTimeout(() => {
        if (canAutoShow() && !dialog.open) openModal({ manual: false })
      }, DOWNLOAD_DELAY_MS)
    })
  })

  // 深度瀏覽備援觸發：捲動超過 55% 且停留滿 25 秒
  function checkScrollTrigger() {
    if (!canAutoShow() || dialog.open) return
    const maxScroll = document.documentElement.scrollHeight - window.innerHeight
    if (maxScroll > 0 && window.scrollY / maxScroll >= SCROLL_RATIO) reachedDepth = true
    if (reachedDepth && Date.now() - enteredAt >= DWELL_MS) openModal({ manual: false })
  }
  window.addEventListener('scroll', checkScrollTrigger, { passive: true })
  dwellTimer = setTimeout(checkScrollTrigger, DWELL_MS)

  syncFab()

  // 預覽參數：?preview-star=1 直接預覽，不影響一般訪客
  if (params.get('preview-star') === '1') {
    requestAnimationFrame(() => openModal({ manual: true }))
  }
})()
