// SPDX-License-Identifier: AGPL-3.0-only
// 九款工具面板裡的大圖。每款都畫：真的錶頭資料（從這軌實際處理時記下來的，跟著播放頭走）＋可以拖的點。
// 圖只認 ctx：{values, band, series(k) → (frame) → 數值或 null, frame, rate, curve, text, on}，不碰瀏覽器以外的東西。
const INK = '#191815', RED = '#C32B20', YEL = '#FFD045', MINT = 'rgba(156,220,200,.42)', GRID = 'rgba(25,24,21,.12)', SOFT = 'rgba(25,24,21,.55)';
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const BACK = 3.5, AHEAD = .5; // 圖上顯示播放頭前 3.5 秒到後 0.5 秒

function frame(g, w, h) {
  g.clearRect(0, 0, w, h);
  g.font = '700 10px "SS Sans Latin", sans-serif';
  g.lineWidth = 1;
}
function hline(g, w, y, color = GRID, dash = []) { g.strokeStyle = color; g.setLineDash(dash); g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); g.setLineDash([]); }
function label(g, text, x, y, color = SOFT, align = 'left') { g.fillStyle = color; g.textAlign = align; g.textBaseline = 'alphabetic'; g.fillText(text, x, y); }
// 時間軸上的一條線：x 是時間（播放頭在 BACK/(BACK+AHEAD) 的位置）。
function trace(g, ctx, w, k, toY, color, width = 2, fill = null) {
  const f = ctx.series(k);
  if (!f) return false;
  const span = (BACK + AHEAD) * ctx.rate, start = ctx.frame - BACK * ctx.rate;
  g.strokeStyle = color; g.lineWidth = width; g.beginPath();
  let pen = false, any = false;
  for (let x = 0; x <= w; x += 2) {
    const v = f(start + x / w * span);
    if (v === null || !Number.isFinite(v)) { pen = false; continue; }
    const y = toY(v);
    if (pen) g.lineTo(x, y); else g.moveTo(x, y);
    pen = any = true;
  }
  g.stroke();
  if (fill && any) {
    g.fillStyle = fill; g.beginPath(); g.moveTo(0, toY(-Infinity));
    for (let x = 0; x <= w; x += 2) { const v = f(start + x / w * span); g.lineTo(x, toY(v === null || !Number.isFinite(v) ? -Infinity : v)); }
    g.lineTo(w, toY(-Infinity)); g.closePath(); g.fill();
  }
  g.lineWidth = 1;
  return any;
}
function playhead(g, w, h) { const x = w * BACK / (BACK + AHEAD); g.strokeStyle = 'rgba(195,43,32,.55)'; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); g.setLineDash([]); }
function dot(g, x, y, active, text = '') {
  g.beginPath(); g.arc(x, y, active ? 9 : 7, 0, Math.PI * 2);
  g.fillStyle = active ? RED : YEL; g.fill(); g.lineWidth = 2; g.strokeStyle = INK; g.stroke(); g.lineWidth = 1;
  if (text) { g.fillStyle = active ? '#fff' : INK; g.font = '900 10px "SS Sans Latin", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, x, y + .5); g.font = '700 10px "SS Sans Latin", sans-serif'; }
}
const at = (ctx, k) => { const f = ctx.series(k); return f ? f(ctx.frame) : null; };
const fmt = (v, d = 1) => v === null || !Number.isFinite(v) ? '—' : v.toFixed(d);
const NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const noteName = m => m < 0 || m === null || !Number.isFinite(m) ? '—' : `${NOTES[Math.round(m) % 12]}${Math.floor(Math.round(m) / 12) - 1}`;

// dB 為縱軸的動態工具共用：lo～hi dB。
const dbAxis = (h, lo, hi) => ({toY: v => h - 8 - (clamp(v, lo, hi) - lo) / (hi - lo) * (h - 22), fromY: y => lo + (h - 8 - y) / (h - 22) * (hi - lo)});
function dbGrid(g, w, h, ax, marks) { for (const m of marks) { const y = ax.toY(m); hline(g, w, y); label(g, `${m} dB`, 4, y - 3); } }
// 壓縮量：從上往下的紅色區塊。
function reductionBars(g, ctx, w, h, k, scale) {
  const f = ctx.series(k);
  if (!f) return;
  const span = (BACK + AHEAD) * ctx.rate, start = ctx.frame - BACK * ctx.rate;
  g.fillStyle = 'rgba(195,43,32,.55)';
  for (let x = 0; x < w; x += 3) { const v = f(start + x / w * span); if (v !== null && Number.isFinite(v) && Math.abs(v) > .05) g.fillRect(x, 0, 2, Math.min(h * .6, Math.abs(v) * scale)); }
}

export const GRAPHS = {
  eq: {
    tag: ctx => `${ctx.text.band(ctx.band)} · ${ctx.fmtParam('freq' + ctx.band)}`,
    axes(w, h) { return {fx: f => Math.log10(f / 20) / 3 * w, xf: x => 20 * 1000 ** clamp(x / w, 0, 1), dy: db => h / 2 - db / 18 * h * .42, yd: y => (h / 2 - y) / (h * .42) * 18}; },
    draw(g, w, h, ctx) {
      frame(g, w, h);
      const a = this.axes(w, h);
      for (const f of [80, 300, 1000, 3600, 10000]) { const x = a.fx(f); g.strokeStyle = GRID; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); label(g, f >= 1000 ? `${f / 1000}k` : `${f}`, x + 3, h - 5); }
      hline(g, w, h / 2, 'rgba(25,24,21,.28)', [4, 4]);
      if (ctx.curve) {
        g.beginPath(); g.moveTo(0, h / 2);
        for (const p of ctx.curve) g.lineTo(a.fx(p.f), a.dy(clamp(p.db, -20, 20)));
        g.lineTo(w, h / 2); g.closePath(); g.fillStyle = MINT; g.fill();
        g.beginPath(); ctx.curve.forEach((p, i) => (i ? g.lineTo : g.moveTo).call(g, a.fx(p.f), a.dy(clamp(p.db, -20, 20))));
        g.strokeStyle = INK; g.lineWidth = 2.5; g.stroke(); g.lineWidth = 1;
      }
      for (const hd of this.handles(w, h, ctx)) {
        const i = hd.band, live = at(ctx, 4 + i); // 動態段這一刻實際加減了多少（核心錶頭）
        if (live !== null && Math.abs(live) > .05) { g.strokeStyle = RED; g.lineWidth = 3; g.beginPath(); g.moveTo(hd.x, hd.y); g.lineTo(hd.x, a.dy(clamp(ctx.values['gain' + i] + live, -18, 18))); g.stroke(); g.lineWidth = 1; }
        dot(g, hd.x, hd.y, i === ctx.band, String(i));
      }
    },
    handles(w, h, ctx) {
      const a = this.axes(w, h), out = [];
      for (let i = 1; i <= 8; ++i) {
        if (!ctx.values['on' + i] && i !== ctx.band) continue;
        const cut = ctx.values['type' + i] >= 3;
        out.push({band: i, x: a.fx(ctx.values['freq' + i]), y: a.dy(cut ? 0 : ctx.values['gain' + i]),
          drag: (x, y) => ({['freq' + i]: Math.round(a.xf(x) * 10) / 10, ...(cut ? {} : {['gain' + i]: Math.round(clamp(a.yd(y), -18, 18) * 10) / 10}), ['on' + i]: 1})});
      }
      return out;
    }
  },
  magnet: {
    tag: ctx => `${ctx.text.sung} ${noteName(at(ctx, 5))} → ${ctx.text.pulled} ${noteName(at(ctx, 6))}`,
    draw(g, w, h, ctx) {
      frame(g, w, h);
      // 縱軸範圍：看得到的這段裡，唱到的音的第 5～95 百分位，上下各留 2 個半音（至少 10、最多 24 個半音）。
      // 範圍外的點（多半是八度誤判或氣音）不畫成線，在上下邊畫小三角形老實標出來。
      const f5 = ctx.series(5);
      let lo = 53, hi = 67;
      if (f5) {
        const v = [];
        for (let t = -BACK; t <= AHEAD; t += .02) { const m = f5(ctx.frame + t * ctx.rate); if (m > 0) v.push(m); }
        if (v.length) {
          v.sort((a, b) => a - b);
          const p5 = v[Math.floor(v.length * .05)], p95 = v[Math.min(v.length - 1, Math.floor(v.length * .95))], mid = (p5 + p95) / 2;
          const span = Math.max(10, Math.min(24, p95 - p5 + 4));
          lo = Math.floor(mid - span / 2); hi = lo + Math.ceil(span);
        }
      }
      const toY = m => h - 10 - (m - lo) / (hi - lo) * (h - 24);
      for (let m = Math.ceil(lo); m <= hi; ++m) { const black = [1, 3, 6, 8, 10].includes(m % 12); g.fillStyle = black ? 'rgba(25,24,21,.06)' : 'transparent'; g.fillRect(0, toY(m + .5), w * .76, toY(m - .5) - toY(m + .5)); if (m % 12 === ctx.values.root % 12) label(g, noteName(m), 4, toY(m) + 4); }
      const sung = ctx.series(5), pulled = ctx.series(6);
      g.save(); g.beginPath(); g.rect(0, 0, w * .76, h); g.clip();
      const sx = w * .76;
      const out = pitchTrace(g, ctx, sx, h, 5, lo, hi, toY, 'rgba(25,24,21,.45)', 3) + pitchTrace(g, ctx, sx, h, 6, lo, hi, toY, RED, 2.5);
      playhead(g, sx, h);
      g.restore();
      label(g, `● ${ctx.text.sung}`, 8, 14, 'rgba(25,24,21,.6)'); label(g, `● ${ctx.text.pulled}`, 64, 14, RED);
      if (out) label(g, `▲▼ ${ctx.text.outOfRange}`, 128, 14, SOFT);
      if (!sung && !pulled) label(g, ctx.text.noData, sx / 2, h / 2, SOFT, 'center');
      // 右邊：吸回去的樣子。橫軸是速度（越右越慢），縱軸是保留滑音。
      const bx = w * .79, bw = w * .2, by = 18, bh = h - 36;
      g.strokeStyle = 'rgba(25,24,21,.35)'; g.strokeRect(bx, by, bw, bh);
      const sp = ctx.values.speed / 200, el = ctx.values.elastic / 100; // 示意：速度越慢越晚吸到，保留滑音越多吸得越少
      g.strokeStyle = INK; g.lineWidth = 2; g.beginPath();
      for (let i = 0; i <= 40; ++i) { const u = i / 40, tau = .02 + sp * .5, y = Math.exp(-u / tau); const yy = by + bh * .15 + (1 - y * (1 - el * .6)) * bh * .7; (i ? g.lineTo : g.moveTo).call(g, bx + u * bw, yy); }
      g.stroke(); g.lineWidth = 1;
      label(g, `${ctx.values.speed} ms`, bx + 4, by + bh + 12);
      const hd = this.handles(w, h, ctx)[0]; dot(g, hd.x, hd.y, true);
    },
    handles(w, h, ctx) {
      const bx = w * .79, bw = w * .2, by = 18, bh = h - 36;
      return [{x: bx + ctx.values.speed / 200 * bw, y: by + (1 - ctx.values.elastic / 100) * bh,
        drag: (x, y) => ({speed: Math.round(clamp((x - bx) / bw, 0, 1) * 200), elastic: Math.round(clamp(1 - (y - by) / bh, 0, 1) * 100)})}];
    }
  },
  ride: {
    tag: ctx => `${ctx.text.input} ${fmt(at(ctx, 0))} → ${ctx.text.output} ${fmt(at(ctx, 1))} dB`,
    draw(g, w, h, ctx) {
      frame(g, w, h);
      const ax = dbAxis(h, -60, 0), v = ctx.values;
      g.fillStyle = 'rgba(255,208,69,.28)'; g.fillRect(0, ax.toY(v.target + v.range), w, ax.toY(v.target - v.range) - ax.toY(v.target + v.range));
      dbGrid(g, w, h, ax, [-48, -36, -24, -12]);
      trace(g, ctx, w, 0, ax.toY, 'rgba(25,24,21,.35)', 2);
      trace(g, ctx, w, 1, ax.toY, INK, 2.5);
      hline(g, w, ax.toY(v.target), RED, [6, 4]);
      label(g, `${ctx.text.target} ${v.target} dB`, w - 58, ax.toY(v.target) - 5, RED, 'right');
      playhead(g, w, h);
      for (const hd of this.handles(w, h, ctx)) dot(g, hd.x, hd.y, hd.main);
    },
    handles(w, h, ctx) {
      const ax = dbAxis(h, -60, 0), v = ctx.values;
      return [{main: true, x: w - 40, y: ax.toY(v.target), drag: (x, y) => ({target: Math.round(clamp(ax.fromY(y), -36, -10) * 10) / 10})},
        {x: w - 80, y: ax.toY(v.target + v.range), drag: (x, y) => ({range: Math.round(clamp(ax.fromY(y) - v.target, 0, 15) * 10) / 10})}];
    }
  },
  glue: {
    tag: ctx => `${ctx.text.reduction} ${fmt(Math.abs(at(ctx, 2) ?? NaN))} dB`,
    draw(g, w, h, ctx) {
      frame(g, w, h);
      const ax = dbAxis(h, -60, 0);
      dbGrid(g, w, h, ax, [-48, -36, -24, -12]);
      reductionBars(g, ctx, w, h, 2, 8);
      trace(g, ctx, w, 0, ax.toY, 'rgba(25,24,21,.4)', 2);
      trace(g, ctx, w, 1, ax.toY, INK, 2.5);
      hline(g, w, ax.toY(ctx.values.threshold), RED, [6, 4]);
      label(g, `${ctx.text.threshold} ${ctx.values.threshold} dB`, w - 58, ax.toY(ctx.values.threshold) - 5, RED, 'right');
      playhead(g, w, h);
      const hd = this.handles(w, h, ctx)[0]; dot(g, hd.x, hd.y, true);
    },
    handles(w, h, ctx) { const ax = dbAxis(h, -60, 0); return [{x: w - 40, y: ax.toY(ctx.values.threshold), drag: (x, y) => ({threshold: Math.round(clamp(ax.fromY(y), -48, 0) * 10) / 10})}]; }
  },
  ess: {
    tag: ctx => `${ctx.text.reduction} ${fmt(Math.abs(at(ctx, 2) ?? NaN))} dB`,
    draw(g, w, h, ctx) {
      frame(g, w, h);
      const ax = dbAxis(h, -60, 0), y = 10 + ctx.values.amount * 8;
      dbGrid(g, w, h, ax, [-48, -36, -24]);
      trace(g, ctx, w, 0, ax.toY, 'rgba(25,24,21,.4)', 2);
      reductionBars(g, ctx, w, h, 2, 8);
      hline(g, w, y, RED, [6, 4]);
      label(g, `${ctx.text.amount} ≤ ${ctx.values.amount} dB`, w - 58, y + 14, RED, 'right');
      playhead(g, w, h);
      const hd = this.handles(w, h, ctx)[0]; dot(g, hd.x, hd.y, true);
    },
    handles(w, h, ctx) { return [{x: w - 40, y: 10 + ctx.values.amount * 8, drag: (x, y) => ({amount: Math.round(clamp((y - 10) / 8, 0, 18) * 10) / 10})}]; }
  },
  push: {
    tag: ctx => `${ctx.text.peak} ${fmt(at(ctx, 4))} dBTP · ${ctx.text.reduction} ${fmt(Math.abs(at(ctx, 2) ?? NaN))} dB`,
    draw(g, w, h, ctx) {
      frame(g, w, h);
      const ax = dbAxis(h, -36, 3);
      dbGrid(g, w, h, ax, [-30, -20, -10, 0]);
      reductionBars(g, ctx, w, h, 2, 10);
      trace(g, ctx, w, 1, ax.toY, 'rgba(25,24,21,.45)', 2);
      trace(g, ctx, w, 4, ax.toY, INK, 2.5);
      hline(g, w, ax.toY(ctx.values.ceiling), RED, [6, 4]);
      label(g, `${ctx.text.ceiling} ${ctx.values.ceiling} dBTP`, w - 58, ax.toY(ctx.values.ceiling) + 14, RED, 'right');
      playhead(g, w, h);
      const hd = this.handles(w, h, ctx)[0]; dot(g, hd.x, hd.y, true);
    },
    handles(w, h, ctx) { const ax = dbAxis(h, -36, 3); return [{x: w - 40, y: ax.toY(ctx.values.ceiling), drag: (x, y) => ({ceiling: Math.round(clamp(ax.fromY(y), -12, 0) * 10) / 10})}]; }
  },
  click: amountGraph('repair', 100),
  room: amountGraph('amount', 100),
  space: {
    tag: ctx => `${ctx.text.decay} ${ctx.values.decay.toFixed(2)} s · ${ctx.text.predelay} ${Math.round(ctx.values.predelay)} ms`,
    draw(g, w, h, ctx) {
      frame(g, w, h);
      const v = ctx.values, span = 6.4, fx = s => 10 + s / span * (w * .78 - 10), top = 22, bottom = h - 18;
      for (const s of [0, 1, 2, 3, 4, 5, 6]) { const x = fx(s); g.strokeStyle = GRID; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); label(g, `${s}s`, x + 3, h - 5); }
      // 殘響樣子：原音一根，前置延遲後開始，花 decay 秒掉 60 dB。大小與距離決定開頭多高。
      const pre = v.predelay / 1000, level = .35 + .5 * v.size / 100 * (1 - .4 * v.distance / 100);
      g.fillStyle = INK; g.fillRect(fx(0) - 2, top, 4, bottom - top);
      g.beginPath(); g.moveTo(fx(pre), bottom);
      for (let s = pre; s <= span; s += .02) { const db = -60 * (s - pre) / v.decay; g.lineTo(fx(s), bottom - (bottom - top) * level * Math.max(0, 1 + db / 60)); }
      g.lineTo(fx(span), bottom); g.closePath(); g.fillStyle = MINT; g.fill(); g.strokeStyle = INK; g.lineWidth = 2; g.stroke(); g.lineWidth = 1;
      // 右邊：這一刻真的出去多大聲（核心錶頭）。
      const ax = dbAxis(h, -60, 0), bx = w * .84, bw = w * .12;
      g.strokeStyle = 'rgba(25,24,21,.35)'; g.strokeRect(bx, ax.toY(0), bw, ax.toY(-60) - ax.toY(0));
      const lin = at(ctx, 0), lout = at(ctx, 1);
      if (lin !== null) { g.fillStyle = 'rgba(25,24,21,.3)'; g.fillRect(bx + 3, ax.toY(lin), bw / 2 - 4, ax.toY(-60) - ax.toY(lin)); }
      if (lout !== null) { g.fillStyle = RED; g.fillRect(bx + bw / 2 + 1, ax.toY(lout), bw / 2 - 4, ax.toY(-60) - ax.toY(lout)); }
      label(g, ctx.text.input, bx + 2, h - 5); label(g, ctx.text.output, bx + bw / 2 + 2, h - 5);
      for (const hd of this.handles(w, h, ctx)) dot(g, hd.x, hd.y, hd.main);
    },
    handles(w, h, ctx) {
      const v = ctx.values, span = 6.4, fx = s => 10 + s / span * (w * .78 - 10), sx = x => (x - 10) / (w * .78 - 10) * span, top = 22, bottom = h - 18;
      const level = .35 + .5 * v.size / 100 * (1 - .4 * v.distance / 100);
      return [{x: fx(v.predelay / 1000), y: bottom - (bottom - top) * level, drag: (x, y) => ({predelay: Math.round(clamp(sx(x) * 1000, 0, 180)), size: Math.round(clamp(((bottom - y) / (bottom - top) - .35) / .5 / (1 - .4 * v.distance / 100) * 100, 0, 100))})},
        {main: true, x: fx(v.predelay / 1000 + v.decay), y: bottom, drag: x => ({decay: Math.round(clamp(sx(x) - v.predelay / 1000, .25, 6) * 100) / 100})}];
    }
  }
};

// 音高線：沒有音高（氣音、休息）就斷開；相鄰兩點差超過 1.5 個半音（換音或誤判）也斷開，不畫垂直線；
// 超出範圍的點畫成上下邊的小三角形。回傳超出範圍的點數。
function pitchTrace(g, ctx, w, h, k, lo, hi, toY, color, width) {
  const f = ctx.series(k);
  if (!f) return 0;
  const span = (BACK + AHEAD) * ctx.rate, start = ctx.frame - BACK * ctx.rate;
  let prev = null, outside = 0;
  g.strokeStyle = color; g.fillStyle = color; g.lineWidth = width; g.beginPath();
  for (let x = 0; x <= w; x += 2) {
    const v = f(start + x / w * span);
    if (!(v > 0) || !Number.isFinite(v)) { prev = null; continue; }
    if (v < lo - .5 || v > hi + .5) {
      ++outside; prev = null;
      const y = v > hi ? 4 : h - 4, d = v > hi ? 1 : -1;
      g.moveTo(x - 3, y + 4 * d); g.lineTo(x + 3, y + 4 * d); g.lineTo(x, y); g.closePath();
      continue;
    }
    const y = toY(v);
    if (prev === null || Math.abs(v - prev) > 1.5) g.moveTo(x, y); else g.lineTo(x, y);
    prev = v;
  }
  g.stroke(); g.lineWidth = 1;
  return outside;
}

// Click Zapper、Room Shaver：左邊是進來與出去的音量線，紅色是這一刻拿掉了多少；右邊直立的點是強度。
function amountGraph(key, max) {
  return {
    tag: ctx => `${ctx.text.reduction} ${fmt(Math.abs(at(ctx, 2) ?? NaN))} dB`,
    draw(g, w, h, ctx) {
      frame(g, w, h);
      const ax = dbAxis(h, -60, 0), gw = w * .84;
      g.save(); g.beginPath(); g.rect(0, 0, gw, h); g.clip();
      dbGrid(g, gw, h, ax, [-48, -36, -24, -12]);
      reductionBars(g, ctx, gw, h, 2, 6);
      trace(g, ctx, gw, 0, ax.toY, 'rgba(25,24,21,.4)', 2);
      trace(g, ctx, gw, 1, ax.toY, INK, 2.5);
      playhead(g, gw, h);
      g.restore();
      const x = w * .92, top = 18, bottom = h - 18;
      g.strokeStyle = INK; g.lineWidth = 4; g.beginPath(); g.moveTo(x, top); g.lineTo(x, bottom); g.stroke(); g.lineWidth = 1;
      label(g, `${Math.round(ctx.values[key])}%`, x, top - 5, INK, 'center');
      const hd = this.handles(w, h, ctx)[0]; dot(g, hd.x, hd.y, true);
    },
    handles(w, h, ctx) {
      const x = w * .92, top = 18, bottom = h - 18;
      return [{x, y: bottom - ctx.values[key] / max * (bottom - top), drag: (_, y) => ({[key]: Math.round(clamp((bottom - y) / (bottom - top), 0, 1) * max * 10) / 10})}];
    }
  };
}
