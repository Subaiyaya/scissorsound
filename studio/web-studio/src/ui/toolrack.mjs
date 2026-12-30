// SPDX-License-Identifier: AGPL-3.0-only
// 工具鏈＋工具面板：獨立元件，給一份工具定義與狀態就能畫，動作全部用 onAction 丟出去。
// 下半部的版型照核准的 mock：編號貼紙由左到右、箭頭、開關小標，選中的貼紙抬起來指向下面打開的面板
// （圖示、名稱、一句話、大圖、少數大控制、「更多細節」）。桌機版和其他頁面可以原封不動拿去用。
//
// createToolRack(root, {defs, text, art, graphs, onAction})
//   defs：{工具: {name, params: [{id,min,max,def,step,unit,show,type}]}}（web/app/tools.mjs 的 TOOLS）
//   text：{tools: {工具: {nick, role, params}}, eqTypes, roots, scales, ui: {...}}
//   art：工具 → 圖片網址；graphs：GRAPHS（graphs.mjs）
//   回傳 {render(view), tick(live)}
//   view：{chain: [{id,on,values}], open, bypassAll, band, more, busy, progress, curve, focus}
//   live：{frame, rate, series(toolId, k)}
const esc = s => String(s).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
const fill = (s, a, b) => String(s).replace('{a}', a).replace('{b}', b);

export function formatParam(p, v, text) {
  const t = text.ui;
  if (p.type === 'toggle') return v ? t.on : t.off;
  if (p.type === 'select') return (p.id === 'root' ? text.roots : p.id === 'scale' ? text.scales : text.eqTypes)[v] ?? v;
  if (p.unit === 'Hz' && v >= 1000) return `${(v / 1000).toFixed(v >= 10000 ? 1 : 2)} kHz`;
  const dec = p.step >= 1 ? 0 : p.step >= .1 ? 1 : 2;
  const sign = v > 0 && /^(gain|pitch|formant|range|bias)/.test(p.id) ? '+' : '';
  const unit = p.unit === 'st' ? ' st' : p.unit ? (p.unit === ':1' ? ':1' : ' ' + p.unit) : '';
  return `${sign}${Number(v).toFixed(dec)}${unit}`;
}
const toSlider = (p, v) => p.type === 'log' ? Math.round(1000 * Math.log(v / p.min) / Math.log(p.max / p.min)) : v;
const fromSlider = (p, x) => p.type === 'log' ? Math.round(p.min * (p.max / p.min) ** (x / 1000) * 10) / 10 : Number(x);
const syncRange = i => { i.style.setProperty('--attr-min', i.min || 0); i.style.setProperty('--attr-max', i.max || 100); i.style.setProperty('--control-value', i.value); };

export function createToolRack(root, {defs, text, art, graphs, onAction}) {
  root.classList.add('ss-toolrack');
  root.innerHTML = '<div class="chain-strip scroller" role="list"></div><div class="tool-editor-wrap"></div><div class="sr-only" aria-live="polite"></div>';
  const strip = root.children[0], wrap = root.children[1], say = root.children[2];
  let view = null, canvas = null, drag = null, sticker = null, lastLive = null;
  const T = text.ui;
  const slotOf = id => view.chain.find(s => s.id === id);
  const label = (toolId, pid) => text.tools[toolId]?.params?.[pid.replace(/\d+$/, '')] ?? pid;

  function render(v) {
    view = v;
    const chips = [];
    v.chain.forEach((s, i) => {
      if (i) chips.push('<span class="chain-arrow" aria-hidden="true">→</span>');
      const on = s.on && !v.bypassAll, open = v.open === s.id, tt = text.tools[s.id];
      chips.push(`<div class="tool-sticker${on ? '' : ' off'}${open ? ' active' : ''}" role="listitem" tabindex="0" draggable="false" data-tool="${s.id}" data-index="${i}" aria-current="${open}" aria-label="${i + 1}. ${esc(tt.nick)} (${esc(defs[s.id].name)}) ${s.on ? T.on : T.off}" title="${esc(T.moveHint)}">
        <span class="ts-order">${i + 1}</span>
        <img src="${art[s.id]}" alt="" draggable="false">
        <div class="ts-head"><span class="ts-nick">${esc(tt.nick)}</span>
          <button type="button" class="ts-sw" data-toggle="${s.id}" role="switch" aria-checked="${s.on}">${s.on ? T.on : T.off}</button></div>
        <span class="ts-en">${esc(defs[s.id].name)}</span>
      </div>`);
    });
    chips.push(`<button type="button" class="add-tool-btn" data-add><span>+</span><span>${esc(T.addTool)}</span></button>`);
    strip.innerHTML = chips.join('');
    if (v.focus) strip.querySelector(`[data-tool="${v.focus}"]`)?.focus();
    renderPanel();
  }

  function renderPanel() {
    const v = view, s = slotOf(v.open) ?? v.chain[0];
    canvas = null;
    if (!s) { wrap.innerHTML = `<div class="tool-card"><div class="tc-info"><p class="tc-role">${esc(T.noToolYet)}</p></div></div>`; return; }
    const def = defs[s.id], tt = text.tools[s.id], isEq = s.id === 'eq';
    let params = def.params;
    if (isEq) params = params.filter(p => p.id.replace(/\D+/, '') === String(v.band));
    const main = params.filter(p => p.show === 'main'), more = params.filter(p => p.show === 'more');
    const shown = v.more ? [...main, ...more] : main;
    const control = p => {
      const val = s.values[p.id], name = esc(label(s.id, p.id));
      if (p.type === 'toggle') return `<div class="param-item"><div class="param-toggle-row"><span class="param-name">${name}</span><button type="button" class="ts-sw" data-ptoggle="${p.id}" role="switch" aria-checked="${!!val}">${val ? T.on : T.off}</button></div></div>`;
      if (p.type === 'select') {
        const list = p.id === 'root' ? text.roots : p.id === 'scale' ? text.scales : text.eqTypes;
        return `<label class="param-item"><span class="param-top"><span class="param-name">${name}</span></span><select class="param-select" data-pselect="${p.id}">${list.map((x, i) => i < p.min || i > p.max ? '' : `<option value="${i}"${i === val ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select></label>`;
      }
      return `<label class="param-item"><span class="param-top"><span class="param-name">${name}</span><span class="param-val" data-out="${p.id}">${esc(formatParam(p, val, text))}</span></span>
        <input type="range" class="ss-range" data-prange="${p.id}" min="${p.type === 'log' ? 0 : p.min}" max="${p.type === 'log' ? 1000 : p.max}" step="${p.type === 'log' ? 1 : p.step}" value="${toSlider(p, val)}" aria-label="${name}"></label>`;
    };
    const status = v.busy ? `<span class="viz-busy${v.preview ? ' preview' : ''}">${esc(v.busyText ?? fill(T.busy, Math.round((v.progress ?? 0) * 100)))}</span>` : !s.on || v.bypassAll ? `<span class="viz-busy off">${esc(T.offTool)}</span>` : '';
    wrap.innerHTML = `<div class="tool-card" data-tool="${s.id}">
      <div class="tc-info"><div>
        <div class="tc-head"><img src="${art[s.id]}" alt=""><div><div class="tc-nick">${esc(tt.nick)}</div><span class="tc-brand">${esc(def.name)}</span></div></div>
        <p class="tc-role">${esc(tt.role)}</p></div>
        <div class="tc-foot"><button type="button" class="mini-btn" data-reset>${esc(T.reset)}</button><button type="button" class="mini-btn danger" data-remove>${esc(T.remove)}</button></div>
      </div>
      <div class="tc-body with-viz">
        <div class="eq-viz-box"><canvas class="tool-graph" tabindex="0" aria-label="${esc(tt.nick)}"></canvas><span class="eq-viz-tag"></span>${status}${isEq ? `<span class="viz-note">${esc(T.staticCurve)}</span>` : ''}</div>
        <div class="tc-controls scroller">
          ${isEq ? `<div class="band-row"><div class="band-chips" role="group">${[1, 2, 3, 4, 5, 6, 7, 8].map(i => `<button type="button" class="band-chip${s.values['on' + i] ? ' lit' : ''}" data-band="${i}" aria-pressed="${i === v.band}">${i}</button>`).join('')}</div><span class="band-title">${esc(fill(T.bandTitle, v.band, text.eqTypes[s.values['type' + v.band]]))}</span></div>` : ''}
          <div class="params-grid">${shown.map(control).join('')}</div>
          ${more.length ? `<button type="button" class="more-btn" data-more aria-expanded="${!!v.more}">${esc(v.more ? T.less : T.more)}</button>` : ''}
        </div>
      </div></div>`;
    wrap.querySelectorAll('input[type=range]').forEach(syncRange);
    canvas = wrap.querySelector('canvas');
    draw();
  }

  function graphCtx(live) {
    const s = slotOf(view.open) ?? view.chain[0], def = defs[s.id];
    return {values: s.values, band: view.band, curve: view.curve, rate: live?.rate ?? 48000, frame: live?.frame ?? 0, on: s.on && !view.bypassAll,
      series: k => live?.series?.(s.id, k) ?? null, text: {...T, band: i => fill(T.band, i)},
      fmtParam: id => formatParam(def.params.find(p => p.id === id), s.values[id], text)};
  }
  function size() {
    if (!canvas) return null;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return null;
    const dpr = Math.min(2, devicePixelRatio || 1);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
    const g = canvas.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    return {g, w, h};
  }
  function draw(live = lastLive) {
    lastLive = live;
    const s = slotOf(view?.open) ?? view?.chain[0], gr = s && graphs[s.id], z = size();
    if (!gr || !z) return;
    const ctx = graphCtx(live);
    gr.draw(z.g, z.w, z.h, ctx);
    const tag = wrap.querySelector('.eq-viz-tag');
    if (tag) tag.textContent = gr.tag(ctx);
  }

  // 圖上的點：拖拉直接改參數（連續拖拉只算一步復原）。
  const handleAt = e => {
    const s = slotOf(view.open) ?? view.chain[0], gr = graphs[s.id], r = canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    const hs = gr.handles(r.width, r.height, graphCtx(lastLive));
    let best = null, d = 16;
    for (const h of hs) { const k = Math.hypot(h.x - x, h.y - y); if (k < d) { d = k; best = h; } }
    return {best, x, y, s, hs};
  };
  wrap.addEventListener('pointerdown', e => {
    if (e.target !== canvas) return;
    const {best, s} = handleAt(e);
    if (!best) return;
    if (best.band && best.band !== view.band) onAction({type: 'band', band: best.band});
    drag = {tool: s.id, handle: best, key: `graph:${s.id}:${Date.now()}`, index: (handleAt(e).hs).indexOf(best)};
    canvas.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  wrap.addEventListener('pointermove', e => {
    if (!canvas || e.target !== canvas) return;
    if (!drag) { canvas.style.cursor = handleAt(e).best ? 'grab' : ''; return; }
    const r = canvas.getBoundingClientRect(), hs = graphs[drag.tool].handles(r.width, r.height, graphCtx(lastLive));
    const h = hs[drag.index] ?? drag.handle;
    const values = h.drag(e.clientX - r.left, e.clientY - r.top);
    onAction({type: 'params', id: drag.tool, values, merge: drag.key});
  });
  const endDrag = () => { if (drag) { drag = null; onAction({type: 'commit'}); } };
  wrap.addEventListener('pointerup', endDrag);
  wrap.addEventListener('pointercancel', endDrag);

  wrap.addEventListener('click', e => {
    const s = slotOf(view.open) ?? view.chain[0];
    if (!s) return;
    const b = e.target.closest('button');
    if (!b) return;
    if (b.matches('[data-more]')) onAction({type: 'more'});
    else if (b.matches('[data-reset]')) onAction({type: 'reset', id: s.id});
    else if (b.matches('[data-remove]')) onAction({type: 'remove', id: s.id});
    else if (b.dataset.band) onAction({type: 'band', band: Number(b.dataset.band)});
    else if (b.dataset.ptoggle) onAction({type: 'params', id: s.id, values: {[b.dataset.ptoggle]: s.values[b.dataset.ptoggle] ? 0 : 1}});
  });
  wrap.addEventListener('input', e => {
    const r = e.target.closest('[data-prange]');
    if (!r) return;
    syncRange(r);
    const s = slotOf(view.open) ?? view.chain[0], p = defs[s.id].params.find(x => x.id === r.dataset.prange), v = fromSlider(p, r.value);
    const out = wrap.querySelector(`[data-out="${p.id}"]`);
    if (out) out.textContent = formatParam(p, v, text);
    onAction({type: 'params', id: s.id, values: {[p.id]: v}, merge: `slider:${s.id}:${p.id}`});
  });
  wrap.addEventListener('change', e => {
    const sel = e.target.closest('[data-pselect]');
    if (sel) { const s = slotOf(view.open) ?? view.chain[0]; onAction({type: 'params', id: s.id, values: {[sel.dataset.pselect]: Number(sel.value)}}); }
    else if (e.target.closest('[data-prange]')) onAction({type: 'commit'});
  });

  // 貼紙：點一下打開、開關小標切換、拖拉或 Alt＋左右鍵換順序。
  strip.addEventListener('click', e => {
    if (sticker?.moved) return;
    if (e.target.closest('[data-add]')) return onAction({type: 'add'});
    const sw = e.target.closest('[data-toggle]');
    if (sw) return onAction({type: 'toggle', id: sw.dataset.toggle});
    const st = e.target.closest('.tool-sticker');
    if (st) onAction({type: 'open', id: st.dataset.tool});
  });
  strip.addEventListener('keydown', e => {
    const st = e.target.closest('.tool-sticker');
    if (!st) return;
    const i = Number(st.dataset.index);
    if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      const to = i + (e.key === 'ArrowLeft' ? -1 : 1);
      if (to < 0 || to >= view.chain.length) return;
      e.preventDefault();
      onAction({type: 'move', from: i, to, focus: st.dataset.tool});
      say.textContent = fill(T.moved, text.tools[st.dataset.tool].nick, to + 1);
    } else if (e.key === 'Enter' || e.key === ' ') {
      if (e.target.closest('button')) return;
      e.preventDefault(); onAction({type: 'open', id: st.dataset.tool});
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      strip.querySelector(`[data-index="${i + (e.key === 'ArrowLeft' ? -1 : 1)}"]`)?.focus();
    }
  });
  strip.addEventListener('pointerdown', e => {
    const st = e.target.closest('.tool-sticker');
    if (!st || e.target.closest('button') || e.button !== 0) return;
    sticker = {el: st, from: Number(st.dataset.index), x0: e.clientX, moved: false, pointer: e.pointerId};
  });
  strip.addEventListener('pointermove', e => {
    if (!sticker || e.pointerId !== sticker.pointer) return;
    const dx = e.clientX - sticker.x0;
    if (!sticker.moved && Math.abs(dx) < 6) return;
    if (!sticker.moved) { sticker.moved = true; sticker.el.setPointerCapture(e.pointerId); sticker.el.classList.add('dragging'); }
    sticker.el.style.transform = `translateX(${dx}px) rotate(-2deg)`;
    const others = [...strip.querySelectorAll('.tool-sticker')];
    let to = 0;
    for (const o of others) { if (o === sticker.el) continue; const r = o.getBoundingClientRect(); if (e.clientX > r.left + r.width / 2) ++to; }
    sticker.to = to;
    others.forEach(o => o.classList.toggle('drop-before', o !== sticker.el && Number(o.dataset.index) === (to >= sticker.from ? to + 1 : to)));
  });
  const endSticker = () => {
    if (!sticker) return;
    const s = sticker;
    s.el.classList.remove('dragging'); s.el.style.transform = '';
    strip.querySelectorAll('.drop-before').forEach(o => o.classList.remove('drop-before'));
    if (s.moved && s.to !== undefined && s.to !== s.from) onAction({type: 'move', from: s.from, to: s.to, focus: s.el.dataset.tool});
    setTimeout(() => { sticker = null; });
  };
  strip.addEventListener('pointerup', endSticker);
  strip.addEventListener('pointercancel', endSticker);

  // 拖拉中用：只換數值、重畫圖，不重建 DOM（重建會打斷正在拖的滑桿或圖上的點）。
  function update(v) {
    view = v;
    const s = slotOf(v.open) ?? v.chain[0];
    if (!s) return;
    for (const r of wrap.querySelectorAll('[data-prange]')) {
      const p = defs[s.id].params.find(x => x.id === r.dataset.prange);
      if (r !== document.activeElement) { r.value = toSlider(p, s.values[p.id]); syncRange(r); }
      const out = wrap.querySelector(`[data-out="${p.id}"]`);
      if (out) out.textContent = formatParam(p, s.values[p.id], text);
    }
    if (s.id === 'eq') wrap.querySelectorAll('[data-band]').forEach(b => b.classList.toggle('lit', !!s.values['on' + b.dataset.band]));
    draw();
  }
  // 重剪進度：就地更新圖上的小標。
  // text 由外面給（重剪中、排隊中、預覽中…），preview 時換顏色，提醒聽到的不是最終版。
  function status({busy, progress, text, preview}) {
    const box = wrap.querySelector('.eq-viz-box');
    if (!box) return;
    let el = box.querySelector('.viz-busy:not(.off)');
    if (!busy) { el?.remove(); return; }
    if (!el) { el = document.createElement('span'); el.className = 'viz-busy'; box.append(el); }
    el.classList.toggle('preview', !!preview);
    el.textContent = text ?? fill(T.busy, Math.round((progress ?? 0) * 100));
  }

  return {render, update, status, tick: draw, get view() { return view; }};
}
