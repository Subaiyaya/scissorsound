// SPDX-License-Identifier: AGPL-3.0-only
// 手動逐音修音面板（鋼琴捲簾＋音高曲線＋互動拖拉／縮放／切音／合併／原音對照）。
// 沿用 ScissorSound 暖色剪紙視覺風格；所有修改透過 onAction 走同一套 Doc 復原機制。
import {hasActiveTune, MAX_SHIFT, MIN_NOTE_SEC, MIN_STRETCH, MAX_STRETCH} from '../core/tune.mjs';

const esc = s => String(s).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
const fill = (s, a, b) => String(s).replace('{a}', a).replace('{b}', b);
const clamp = (v, lo, hi) => v < lo ? lo : v > hi ? hi : v;
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const BLACK_KEYS = new Set([1, 3, 6, 8, 10]);

export function midiName(m) {
  if (!Number.isFinite(m) || m < 12) return '—';
  const r = Math.round(m);
  const pc = ((r % 12) + 12) % 12;
  return `${NOTE_NAMES[pc]}${Math.floor(r / 12) - 1}`;
}

export function fmtPitchDelta(origPitch, shift) {
  const target = origPitch + shift;
  const cents = Math.round((target - Math.round(target)) * 100);
  const cStr = cents === 0 ? '' : `${cents > 0 ? '+' : ''}${cents}c`;
  const stStr = Math.abs(shift) < 0.005 ? '0.0 st' : `${shift > 0 ? '+' : ''}${shift.toFixed(2)} st`;
  return `${midiName(target)}${cStr ? ' ' + cStr : ''} (${stStr})`;
}

const GUTTER = 54;
const RULER_H = 22;

export function createPitchEditor(root, {text, onAction}) {
  let S = text;
  let view = null; // {clip, track, analysis, notes, rate, bpm, beatsPerBar, playPos, playing, compare, canUndo, canRedo}
  let tool = 'select'; // 'select' | 'split'
  let snapPitch = true;
  let selId = null, selId2 = null, hoverId = null, hoverEdge = null, hoverFrame = null;
  let drag = null, pan = null;
  let pxPerSec = 140;
  let scrollX = 0; // source-relative frames from clip.offset
  let loMidi = 54, hiMidi = 74;
  let fittedClipKey = '';

  root.classList.add('ss-pitcheditor');
  root.innerHTML = `
    <div class="pe-bar" role="toolbar" focusgroup="toolbar wrap" aria-label="${esc(S.tuneToolbar)}" aria-controls="peCanvas">
      <div class="pe-group" role="group">
        <span class="pe-clip-pill" data-pe="clipName"></span>
        <button type="button" class="mini-btn" data-pe="select" aria-pressed="true">${esc(S.tuneSelect)}</button>
        <button type="button" class="mini-btn" data-pe="split" aria-pressed="false">${esc(S.tuneSplit)}</button>
        <button type="button" class="mini-btn" data-pe="merge" disabled>${esc(S.tuneMerge)}</button>
        <button type="button" class="mini-btn" data-pe="snap" aria-pressed="true">${esc(S.tuneSnap)}</button>
      </div>
      <span class="sep-v" role="separator" aria-orientation="vertical"></span>
      <div class="pe-group" role="group">
        <button type="button" class="mini-btn pe-play" data-pe="play" aria-pressed="false">${esc(S.tuneAudition)}</button>
        <button type="button" class="mini-btn pe-orig" data-pe="compare" aria-pressed="false">${esc(S.tuneCompare)}</button>
      </div>
      <span class="sep-v" role="separator" aria-orientation="vertical"></span>
      <div class="pe-group" role="group">
        <button type="button" class="mini-btn" data-pe="undo" disabled>${esc(S.undo)}</button>
        <button type="button" class="mini-btn" data-pe="redo" disabled>${esc(S.redo)}</button>
        <button type="button" class="mini-btn" data-pe="resetNote" disabled>${esc(S.tuneResetNote)}</button>
        <button type="button" class="mini-btn danger" data-pe="resetAll" disabled>${esc(S.tuneResetAll)}</button>
      </div>
      <div class="pe-right">
        <span class="pe-readout" data-pe="readout"></span>
        <button type="button" class="mini-btn" data-pe="zoomOut" title="${esc(S.zoomOut)}" aria-label="${esc(S.zoomOut)}">−</button>
        <button type="button" class="mini-btn" data-pe="zoomIn" title="${esc(S.zoomIn)}" aria-label="${esc(S.zoomIn)}">+</button>
        <button type="button" class="mini-btn" data-pe="fit">${esc(S.tuneFit)}</button>
      </div>
    </div>
    <div class="pe-stage">
      <canvas class="pe-canvas" id="peCanvas" tabindex="0" aria-label="${esc(S.tuneCanvasLabel)}"></canvas>
      <div class="pe-empty" data-pe="empty" hidden></div>
    </div>`;

  const q = name => root.querySelector(`[data-pe="${name}"]`);
  const bar = root.querySelector('.pe-bar');
  const canvas = root.querySelector('#peCanvas');
  const emptyEl = q('empty');

  // Modern Web Guidance toolbar roving tabindex fallback when focusgroup is unsupported.
  if (!('focusGroup' in HTMLElement.prototype)) {
    const items = () => [...bar.querySelectorAll('button')];
    items().forEach((b, i) => { b.tabIndex = i ? -1 : 0; });
    bar.addEventListener('focusin', e => {
      const list = items();
      if (list.includes(e.target)) list.forEach(b => { b.tabIndex = b === e.target ? 0 : -1; });
    });
    bar.addEventListener('keydown', e => {
      const list = items().filter(b => !b.disabled);
      const idx = list.indexOf(document.activeElement);
      if (idx < 0) return;
      let next = -1;
      if (e.key === 'ArrowRight') next = (idx + 1) % list.length;
      else if (e.key === 'ArrowLeft') next = (idx - 1 + list.length) % list.length;
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = list.length - 1;
      if (next >= 0) { e.preventDefault(); list[next].focus(); }
    });
  }

  function activeNotes() {
    if (!view?.clip) return [];
    const list = view.clip.tune?.notes ?? view.analysis?.notes ?? [];
    return list;
  }
  function visibleNotes() {
    if (!view?.clip) return [];
    const {offset, length} = view.clip, end = offset + length;
    return activeNotes().filter(n => n.end > offset && n.start < end);
  }
  function editedCount() {
    let k = 0;
    for (const n of activeNotes()) {
      if (Math.abs(n.shift) > 1e-6 || n.start !== n.srcStart || n.end !== n.srcEnd) ++k;
    }
    return k;
  }
  function noteById(id) { return activeNotes().find(n => n.id === id) ?? null; }
  function mergePair() {
    const list = activeNotes();
    if (!selId || list.length < 2) return null;
    const i = list.findIndex(n => n.id === selId);
    if (i < 0) return null;
    if (selId2) {
      const j = list.findIndex(n => n.id === selId2);
      if (j >= 0 && Math.abs(i - j) === 1) return [list[Math.min(i, j)].id, list[Math.max(i, j)].id];
    }
    if (i + 1 < list.length) return [list[i].id, list[i + 1].id];
    return null;
  }

  function fitView() {
    if (!view?.clip) return;
    const cw = Math.max(200, canvas.clientWidth - GUTTER);
    const durSec = Math.max(0.5, view.clip.length / view.rate);
    pxPerSec = clamp(cw / durSec, 48, 360);
    scrollX = 0;
    const vis = visibleNotes();
    if (vis.length) {
      // 以「音符時長加權」的第 5～95 百分位定視窗，短暫八度誤判不壓扁主旋律，長音與已修音符一定在畫面中央。
      const items = vis.map(n => ({p: n.origPitch + n.shift, w: Math.max(1, n.end - n.start)})).sort((a, b) => a.p - b.p);
      const totalW = items.reduce((s, x) => s + x.w, 0);
      const pct = q => {
        let acc = 0, target = totalW * q;
        for (const it of items) { acc += it.w; if (acc >= target) return it.p; }
        return items[items.length - 1].p;
      };
      let lo = pct(0.05), hi = pct(0.95);
      for (const n of vis) {
        if (Math.abs(n.shift) > 1e-6 || n.id === selId) {
          lo = Math.min(lo, n.origPitch + n.shift, n.origPitch);
          hi = Math.max(hi, n.origPitch + n.shift, n.origPitch);
        }
      }
      const span = Math.max(15, Math.min(26, Math.ceil(hi - lo + 8)));
      const mid = (lo + hi) * 0.5;
      loMidi = clamp(Math.floor(mid - span * 0.5), 24, 96);
      hiMidi = clamp(loMidi + span, loMidi + 12, 108);
    } else {
      loMidi = 54; hiMidi = 74;
    }
  }

  // 座標換算（一律以音檔相對樣本數 srcFrame 表示）
  function geom() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h || !view?.clip) return null;
    const plotW = Math.max(1, w - GUTTER), plotH = Math.max(1, h - RULER_H);
    const rowH = plotH / (hiMidi - loMidi);
    const origin = view.clip.offset + scrollX;
    const toX = srcFrame => GUTTER + ((srcFrame - origin) / view.rate) * pxPerSec;
    const fromX = x => origin + ((x - GUTTER) / pxPerSec) * view.rate;
    const toY = midi => RULER_H + plotH - ((midi - loMidi) / (hiMidi - loMidi)) * plotH;
    const fromY = y => loMidi + ((RULER_H + plotH - y) / plotH) * (hiMidi - loMidi);
    return {w, h, plotW, plotH, rowH, toX, fromX, toY, fromY};
  }

  function clampScroll() {
    if (!view?.clip) return;
    const g = geom();
    if (!g) return;
    const visFrames = (g.plotW / pxPerSec) * view.rate;
    const maxScroll = Math.max(0, view.clip.length - visFrames * 0.5);
    scrollX = clamp(scrollX, 0, maxScroll);
  }

  function updateToolbar() {
    const hasClip = !!view?.clip && view.track?.kind === 'vocal';
    const notes = activeNotes();
    if (selId && !notes.some(n => n.id === selId)) { selId = null; selId2 = null; }
    const sel = noteById(selId);
    const ed = editedCount();

    q('clipName').textContent = hasClip
      ? `${view.clip.name || view.sourceName || ''}${ed ? ` · ${fill(S.tuneEdited, ed)}` : ''}`
      : (view?.track?.kind === 'backing' ? S.tuneBackingOnly : S.tuneNoClip);
    q('select').setAttribute('aria-pressed', tool === 'select');
    q('split').setAttribute('aria-pressed', tool === 'split');
    q('snap').setAttribute('aria-pressed', snapPitch);
    q('play').setAttribute('aria-pressed', !!view?.playing);
    q('play').textContent = view?.playing ? S.pause : S.tuneAudition;
    q('compare').setAttribute('aria-pressed', !!view?.compare);
    q('compare').disabled = !hasClip || !hasActiveTune(view?.clip?.tune);
    q('merge').disabled = !hasClip || !mergePair();
    q('undo').disabled = !view?.canUndo;
    q('redo').disabled = !view?.canRedo;
    const selEdited = !!sel && (Math.abs(sel.shift) > 1e-6 || sel.start !== sel.srcStart || sel.end !== sel.srcEnd);
    q('resetNote').disabled = !selEdited;
    q('resetAll').disabled = !hasClip || !view?.clip?.tune;
    q('select').disabled = !hasClip;
    q('split').disabled = !hasClip || !notes.length;
    q('snap').disabled = !hasClip;
    q('play').disabled = !hasClip;
    q('zoomOut').disabled = !hasClip;
    q('zoomIn').disabled = !hasClip;
    q('fit').disabled = !hasClip;

    if (!hasClip) {
      q('readout').textContent = '';
    } else if (sel) {
      const durMs = Math.round(((sel.end - sel.start) / view.rate) * 1000);
      const offMs = Math.round(((sel.start - sel.srcStart) / view.rate) * 1000);
      const tTag = offMs ? ` · ${offMs > 0 ? '+' : ''}${offMs}ms` : '';
      q('readout').textContent = `${fmtPitchDelta(sel.origPitch, sel.shift)} · ${durMs}ms${tTag}`;
    } else {
      q('readout').textContent = fill(S.tuneReadoutEmpty, visibleNotes().length);
    }

    if (!hasClip) {
      emptyEl.hidden = false;
      emptyEl.textContent = view?.track?.kind === 'backing' ? S.tuneBackingOnly : S.tuneNoClip;
    } else if (!visibleNotes().length) {
      emptyEl.hidden = false;
      emptyEl.textContent = S.tuneNoNotes;
    } else {
      emptyEl.hidden = true;
    }
  }

  function render(v) {
    view = v;
    const clipKey = v?.clip ? `${v.clip.id}:${v.clip.source}:${v.clip.offset}:${v.clip.length}` : '';
    if (clipKey && clipKey !== fittedClipKey) {
      fittedClipKey = clipKey;
      fitView();
    }
    updateToolbar();
    draw();
  }

  function tick(playPos, playing) {
    if (!view) return;
    view.playPos = playPos;
    if (playing !== undefined && view.playing !== playing) {
      view.playing = playing;
      q('play').setAttribute('aria-pressed', !!playing);
      q('play').textContent = playing ? S.pause : S.tuneAudition;
    }
    draw();
  }

  function draw() {
    const g = geom();
    if (!g) return;
    const dpr = Math.min(2, devicePixelRatio || 1);
    const pw = Math.round(g.w * dpr), ph = Math.round(g.h * dpr);
    if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
    const c = canvas.getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0);

    // 紙底
    c.fillStyle = '#FFFAF0';
    c.fillRect(0, 0, g.w, g.h);

    // 1. 鋼琴列底紋
    c.save();
    c.beginPath();
    c.rect(GUTTER, RULER_H, g.plotW, g.plotH);
    c.clip();

    const loInt = Math.floor(loMidi) - 1, hiInt = Math.ceil(hiMidi) + 1;
    for (let m = loInt; m <= hiInt; ++m) {
      const pc = ((m % 12) + 12) % 12;
      const yTop = g.toY(m + 0.5), yBot = g.toY(m - 0.5);
      if (BLACK_KEYS.has(pc)) {
        c.fillStyle = 'rgba(25,24,21,0.05)';
        c.fillRect(GUTTER, yTop, g.plotW, yBot - yTop);
      }
      if (pc === 0) {
        c.fillStyle = 'rgba(25,24,21,0.22)';
        c.fillRect(GUTTER, Math.round(yBot), g.plotW, 1);
      } else if (pc === 5) {
        c.fillStyle = 'rgba(25,24,21,0.09)';
        c.fillRect(GUTTER, Math.round(yBot), g.plotW, 1);
      }
    }

    // 拖移音高時高亮目標半音列
    const dragNote = drag ? noteById(drag.noteId) : null;
    if (drag?.axis === 'pitch' && dragNote) {
      const targetRow = Math.round(dragNote.origPitch + dragNote.shift);
      const yTop = g.toY(targetRow + 0.5);
      c.fillStyle = 'rgba(255,208,69,0.32)';
      c.fillRect(GUTTER, yTop, g.plotW, g.rowH);
      c.fillStyle = 'rgba(195,43,32,0.45)';
      c.fillRect(GUTTER, yTop, g.plotW, 1);
      c.fillRect(GUTTER, yTop + g.rowH, g.plotW, 1);
    }

    // 2. 拍點格線（對齊 DAW 主時間軸 BPM）
    const beatFrames = view.rate * 60 / (view.bpm || 120);
    const barFrames = beatFrames * (view.beatsPerBar || 4);
    const clipStartAt = view.clip.at - view.clip.offset; // srcFrame 0 在時間軸的位置
    const visStartSrc = g.fromX(GUTTER), visEndSrc = g.fromX(g.w);
    const firstBeat = Math.floor((clipStartAt + visStartSrc) / beatFrames);
    const lastBeat = Math.ceil((clipStartAt + visEndSrc) / beatFrames);
    for (let b = firstBeat; b <= lastBeat; ++b) {
      const tlFrame = b * beatFrames;
      const srcFrame = tlFrame - clipStartAt;
      const x = Math.round(g.toX(srcFrame));
      if (x < GUTTER || x > g.w) continue;
      const isBar = ((b % (view.beatsPerBar || 4)) + (view.beatsPerBar || 4)) % (view.beatsPerBar || 4) === 0;
      c.fillStyle = isBar ? 'rgba(25,24,21,0.18)' : 'rgba(25,24,21,0.065)';
      c.fillRect(x, RULER_H, 1, g.plotH);
    }

    // 片段裁切範圍外淡淡遮罩（若有修剪）
    const clipLeftX = g.toX(view.clip.offset), clipRightX = g.toX(view.clip.offset + view.clip.length);
    if (clipLeftX > GUTTER) { c.fillStyle = 'rgba(25,24,21,0.08)'; c.fillRect(GUTTER, RULER_H, clipLeftX - GUTTER, g.plotH); }
    if (clipRightX < g.w) { c.fillStyle = 'rgba(25,24,21,0.08)'; c.fillRect(clipRightX, RULER_H, g.w - clipRightX, g.plotH); }

    const notes = activeNotes();
    const tr = view.analysis?.track;

    // 3. 原始音高曲線（虛線）
    if (tr && tr.count > 0) {
      c.strokeStyle = 'rgba(25,24,21,0.38)';
      c.lineWidth = 1.4;
      c.setLineDash([4, 3]);
      c.beginPath();
      let pen = false;
      for (let i = 0; i < tr.count; ++i) {
        const p = tr.pos[i], m = tr.midi[i];
        if (p < view.clip.offset || p > view.clip.offset + view.clip.length || p < visStartSrc - view.rate * 0.1 || p > visEndSrc + view.rate * 0.1) { pen = false; continue; }
        if (!(m > 0)) { pen = false; continue; }
        const x = g.toX(p), y = g.toY(m);
        if (pen && Math.abs(m - tr.midi[i - 1]) < 3) c.lineTo(x, y); else c.moveTo(x, y);
        pen = true;
      }
      c.stroke();
      c.setLineDash([]);
    }

    // 4. 音符塊（先畫原位虛框，再畫剪紙音塊＋修後紅線）
    const halfH = clamp(g.rowH * 0.44, 6, 15);
    for (const n of notes) {
      if (n.end < visStartSrc - view.rate * 0.1 || n.start > visEndSrc + view.rate * 0.1) continue;
      if (n.end <= view.clip.offset || n.start >= view.clip.offset + view.clip.length) continue;
      const edited = Math.abs(n.shift) > 1e-6 || n.start !== n.srcStart || n.end !== n.srcEnd;
      const isSel = n.id === selId;
      const isSel2 = n.id === selId2;
      const isHover = n.id === hoverId;

      if (edited) {
        const ox = g.toX(n.srcStart), ow = Math.max(4, g.toX(n.srcEnd) - ox), oy = g.toY(n.origPitch) - halfH * 0.85;
        c.save();
        c.setLineDash([3, 3]);
        c.strokeStyle = 'rgba(25,24,21,0.38)';
        c.lineWidth = 1.2;
        c.beginPath();
        c.roundRect(ox, oy, ow, halfH * 1.7, 3);
        c.stroke();
        c.restore();
      }

      const x0 = g.toX(n.start), x1 = g.toX(n.end), bw = Math.max(6, x1 - x0);
      const yMid = g.toY(n.origPitch + n.shift);
      const y0 = yMid - halfH, bh = halfH * 2;

      // 選中光暈
      if (isSel || isSel2) {
        c.fillStyle = isSel ? '#FFD045' : '#8CE0C6';
        c.beginPath();
        c.roundRect(x0 - 3, y0 - 3, bw + 6, bh + 6, 5);
        c.fill();
      }

      // 剪紙陰影
      c.fillStyle = 'rgba(25,24,21,0.22)';
      c.beginPath();
      c.roundRect(x0 + 2, y0 + 2.5, bw, bh, 3);
      c.fill();

      // 音塊本體
      c.fillStyle = edited ? '#C32B20' : (isHover ? '#F9E8B8' : '#ECE3CD');
      c.strokeStyle = '#191815';
      c.lineWidth = isSel ? 2 : 1.5;
      c.beginPath();
      c.roundRect(x0, y0, bw, bh, 3);
      c.fill();
      c.stroke();

      // 音塊內的即時修後音高曲線（保留抖音與滑音一目了然）
      if (tr && tr.count > 0) {
        c.save();
        c.beginPath();
        c.roundRect(x0 + 1, RULER_H, Math.max(1, bw - 2), g.plotH, 2);
        c.clip();
        c.strokeStyle = edited ? 'rgba(255,250,240,0.92)' : '#C32B20';
        c.lineWidth = 2;
        c.beginPath();
        let pen = false;
        const srcSpan = Math.max(1, n.srcEnd - n.srcStart);
        const outSpan = Math.max(1, n.end - n.start);
        for (let i = 0; i < tr.count; ++i) {
          const sp = tr.pos[i], m = tr.midi[i];
          if (sp < n.srcStart || sp > n.srcEnd) continue;
          if (!(m > 0)) { pen = false; continue; }
          const outPos = n.start + ((sp - n.srcStart) / srcSpan) * outSpan;
          const px = g.toX(outPos), py = g.toY(m + n.shift);
          if (pen && Math.abs(m - tr.midi[i - 1]) < 3) c.lineTo(px, py); else c.moveTo(px, py);
          pen = true;
        }
        c.stroke();
        c.restore();
      }

      // 音名標籤
      if (bw >= 30) {
        c.font = '900 10.5px "SS Sans Latin", sans-serif';
        c.fillStyle = edited ? '#FFFAF0' : '#191815';
        c.textAlign = 'left';
        c.textBaseline = 'middle';
        c.fillText(midiName(n.origPitch + n.shift), x0 + 5, yMid + 0.5);
      }

      // 已修音黃色大頭針
      if (edited && bw >= 16) {
        c.fillStyle = '#FFD045';
        c.strokeStyle = '#191815';
        c.lineWidth = 1.2;
        c.beginPath();
        c.arc(x1 - 6, y0 + 5, 3.5, 0, Math.PI * 2);
        c.fill();
        c.stroke();
      }

      // 選中或滑過的左右縮放把手
      if ((isSel || isHover) && tool === 'select' && bw >= 14) {
        const hw = 5, hh = Math.min(bh - 4, 16);
        for (const hx of [x0 - 1, x1 - hw + 1]) {
          c.fillStyle = '#FFFAF0';
          c.strokeStyle = '#191815';
          c.lineWidth = 1.2;
          c.beginPath();
          c.roundRect(hx, yMid - hh / 2, hw, hh, 1.5);
          c.fill();
          c.stroke();
        }
      }
    }

    // 5. 切音模式預覽剪線
    if (tool === 'split' && hoverId && hoverFrame !== null) {
      const hn = noteById(hoverId);
      if (hn && hoverFrame > hn.start && hoverFrame < hn.end) {
        const sx = g.toX(hoverFrame);
        const ym = g.toY(hn.origPitch + hn.shift);
        c.save();
        c.strokeStyle = '#C32B20';
        c.lineWidth = 2;
        c.setLineDash([4, 3]);
        c.beginPath();
        c.moveTo(sx, ym - halfH - 8);
        c.lineTo(sx, ym + halfH + 8);
        c.stroke();
        c.restore();
      }
    }

    // 6. 拖拉中的即時浮標
    if (drag && dragNote) {
      const cx = g.toX((dragNote.start + dragNote.end) * 0.5);
      const cy = g.toY(dragNote.origPitch + dragNote.shift) - halfH - 12;
      let lbl = '';
      if (drag.axis === 'pitch') lbl = fmtPitchDelta(dragNote.origPitch, dragNote.shift);
      else if (drag.mode === 'move') {
        const dms = Math.round(((dragNote.start - dragNote.srcStart) / view.rate) * 1000);
        lbl = `${dms >= 0 ? '+' : ''}${dms} ms`;
      } else {
        const ms = Math.round(((dragNote.end - dragNote.start) / view.rate) * 1000);
        lbl = `${ms} ms`;
      }
      c.font = '900 11px "SS Sans Latin", monospace';
      const tw = c.measureText(lbl).width + 12;
      const bx = clamp(cx - tw / 2, GUTTER + 4, g.w - tw - 4);
      const by = clamp(cy - 10, RULER_H + 4, g.h - 24);
      c.fillStyle = '#191815';
      c.beginPath();
      c.roundRect(bx, by, tw, 20, 3);
      c.fill();
      c.fillStyle = '#FFD045';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(lbl, bx + tw / 2, by + 10.5);
    }

    // 7. 播放頭
    const playSrc = view.playPos - view.clip.at + view.clip.offset;
    const phX = g.toX(playSrc);
    if (phX >= GUTTER && phX <= g.w) {
      c.fillStyle = '#C32B20';
      c.fillRect(Math.round(phX) - 1, RULER_H, 2, g.plotH);
    }
    c.restore();

    // 8. 頂部小節尺規
    c.fillStyle = '#E7E0D0';
    c.fillRect(GUTTER, 0, g.plotW, RULER_H);
    c.fillStyle = '#191815';
    c.fillRect(0, RULER_H - 1, g.w, 1.5);
    c.font = '800 10px "SS Sans Latin", monospace';
    c.textAlign = 'left';
    c.textBaseline = 'middle';
    const firstBar = Math.floor((clipStartAt + visStartSrc) / barFrames);
    const lastBar = Math.ceil((clipStartAt + visEndSrc) / barFrames);
    for (let barIdx = firstBar; barIdx <= lastBar; ++barIdx) {
      const srcF = barIdx * barFrames - clipStartAt;
      const x = Math.round(g.toX(srcF));
      if (x < GUTTER || x > g.w - 16) continue;
      c.fillStyle = 'rgba(25,24,21,0.35)';
      c.fillRect(x, 4, 1, RULER_H - 5);
      if (barIdx >= 0) {
        c.fillStyle = '#191815';
        c.fillText(String(barIdx + 1), x + 4, RULER_H * 0.5);
      }
    }
    if (phX >= GUTTER && phX <= g.w) {
      c.fillStyle = '#C32B20';
      c.beginPath();
      c.moveTo(phX - 5, 2); c.lineTo(phX + 5, 2); c.lineTo(phX, RULER_H - 2); c.closePath();
      c.fill();
    }

    // 9. 左側鋼琴鍵盤
    c.fillStyle = '#E7E0D0';
    c.fillRect(0, 0, GUTTER, RULER_H);
    c.save();
    c.beginPath();
    c.rect(0, RULER_H, GUTTER, g.plotH);
    c.clip();
    c.fillStyle = '#FBF7EC';
    c.fillRect(0, RULER_H, GUTTER, g.plotH);

    const activeRow = dragNote ? Math.round(dragNote.origPitch + dragNote.shift) : (noteById(selId) ? Math.round(noteById(selId).origPitch + noteById(selId).shift) : -1);
    for (let m = loInt; m <= hiInt; ++m) {
      const pc = ((m % 12) + 12) % 12;
      if (BLACK_KEYS.has(pc)) continue;
      const yTop = g.toY(m + (BLACK_KEYS.has((pc + 1) % 12) ? 0.5 : 0.5));
      const yBot = g.toY(m - 0.5);
      if (m === activeRow) {
        c.fillStyle = '#FFD045';
        c.fillRect(0, yTop, GUTTER, yBot - yTop);
      }
      c.fillStyle = 'rgba(25,24,21,0.28)';
      c.fillRect(0, Math.round(yBot), GUTTER, 1);
      if (pc === 0) {
        c.font = '900 10px "SS Sans Latin", monospace';
        c.fillStyle = '#191815';
        c.textAlign = 'right';
        c.textBaseline = 'middle';
        c.fillText(`C${Math.floor(m / 12) - 1}`, GUTTER - 5, (yTop + yBot) * 0.5);
      }
    }
    const blackW = Math.round(GUTTER * 0.58);
    for (let m = loInt; m <= hiInt; ++m) {
      const pc = ((m % 12) + 12) % 12;
      if (!BLACK_KEYS.has(pc)) continue;
      const yTop = g.toY(m + 0.44), bh = g.rowH * 0.88;
      c.fillStyle = m === activeRow ? '#C32B20' : '#191815';
      c.beginPath();
      c.roundRect(0, yTop, blackW, bh, [0, 2, 2, 0]);
      c.fill();
    }
    c.restore();
    c.fillStyle = '#191815';
    c.fillRect(GUTTER - 1, 0, 1.5, g.h);
  }

  // ===== 命中測試 =====
  function hitTest(x, y, touch = false) {
    const g = geom();
    if (!g || x < GUTTER || y < RULER_H) return null;
    const halfH = clamp(g.rowH * 0.44, 6, 15) + (touch ? 10 : 3);
    const padX = touch ? 8 : 4;
    const edgeW = touch ? 14 : 7;
    const minEdgeBw = touch ? 36 : 12;
    const notes = visibleNotes();
    for (let i = notes.length - 1; i >= 0; --i) {
      const n = notes[i];
      const x0 = g.toX(n.start), x1 = g.toX(n.end), ym = g.toY(n.origPitch + n.shift);
      if (x >= x0 - padX && x <= x1 + padX && Math.abs(y - ym) <= halfH) {
        const bw = x1 - x0;
        let edge = 'body';
        if (tool === 'select' && bw >= minEdgeBw) {
          if (x - x0 <= edgeW) edge = 'left';
          else if (x1 - x <= edgeW) edge = 'right';
        }
        return {note: n, edge};
      }
    }
    return null;
  }

  function pointerCoords(e) {
    const r = canvas.getBoundingClientRect();
    return {x: e.clientX - r.left, y: e.clientY - r.top};
  }

  canvas.addEventListener('pointerdown', e => {
    if (e.button !== 0 || !view?.clip) return;
    canvas.focus({preventScroll: true});
    const {x, y} = pointerCoords(e), g = geom();
    if (!g) return;
    const touch = e.pointerType === 'touch';

    // 點尺規：移動播放頭
    if (y < RULER_H && x >= GUTTER) {
      const srcF = clamp(g.fromX(x), view.clip.offset, view.clip.offset + view.clip.length);
      onAction({type: 'seek', frame: Math.round(view.clip.at + (srcF - view.clip.offset))});
      return;
    }
    if (x < GUTTER) return;

    const hit = hitTest(x, y, touch);
    if (!hit) {
      pan = {x0: x, y0: y, origScrollX: scrollX, origLo: loMidi, origHi: hiMidi, moved: false, pointer: e.pointerId};
      canvas.setPointerCapture(e.pointerId);
      return;
    }

    if (tool === 'split') {
      const cutFrame = Math.round(g.fromX(x));
      selId = hit.note.id; selId2 = null;
      onAction({type: 'split', noteId: hit.note.id, frame: cutFrame});
      return;
    }

    if (e.shiftKey && selId && selId !== hit.note.id) {
      selId2 = hit.note.id;
      updateToolbar(); draw();
      return;
    }

    selId = hit.note.id; selId2 = null;
    drag = {
      noteId: hit.note.id,
      mode: hit.edge, // 'body' | 'left' | 'right'
      axis: hit.edge === 'body' ? null : 'time',
      x0: x, y0: y,
      origStart: hit.note.start,
      origEnd: hit.note.end,
      origShift: hit.note.shift,
      origPitch: hit.note.origPitch,
      key: `tune:${hit.note.id}:${Date.now()}`,
      moved: false,
      pointer: e.pointerId
    };
    canvas.setPointerCapture(e.pointerId);
    updateToolbar(); draw();
  });

  canvas.addEventListener('pointermove', e => {
    if (!view?.clip) return;
    const {x, y} = pointerCoords(e), g = geom();
    if (!g) return;

    if (pan && e.pointerId === pan.pointer) {
      const dx = x - pan.x0, dy = y - pan.y0;
      if (!pan.moved && Math.hypot(dx, dy) < 6) return;
      pan.moved = true;
      scrollX = pan.origScrollX - (dx / pxPerSec) * view.rate;
      clampScroll();
      const span = pan.origHi - pan.origLo;
      const dMidi = (dy / g.plotH) * span;
      loMidi = clamp(pan.origLo + dMidi, 24, 108 - span);
      hiMidi = loMidi + span;
      draw();
      return;
    }

    if (!drag) {
      const hit = hitTest(x, y, e.pointerType === 'touch');
      hoverId = hit?.note.id ?? null;
      hoverEdge = hit?.edge ?? null;
      hoverFrame = x >= GUTTER ? Math.round(g.fromX(x)) : null;
      if (tool === 'split') canvas.style.cursor = hit ? 'crosshair' : 'default';
      else if (hit?.edge === 'left' || hit?.edge === 'right') canvas.style.cursor = 'ew-resize';
      else if (hit) canvas.style.cursor = 'grab';
      else if (y < RULER_H && x >= GUTTER) canvas.style.cursor = 'pointer';
      else canvas.style.cursor = 'default';
      draw();
      return;
    }
    if (e.pointerId !== drag.pointer) return;

    const dx = x - drag.x0, dy = y - drag.y0;
    if (!drag.moved && Math.hypot(dx, dy) < 3) return;
    drag.moved = true;

    if (drag.mode === 'body' && !drag.axis) {
      drag.axis = Math.abs(dy) >= Math.abs(dx) ? 'pitch' : 'time';
    }

    if (drag.axis === 'pitch') {
      const dMidi = -(dy / g.plotH) * (hiMidi - loMidi);
      let nextShift = clamp(drag.origShift + dMidi, -MAX_SHIFT, MAX_SHIFT);
      if (snapPitch && !e.shiftKey) {
        const snappedTarget = Math.round(drag.origPitch + nextShift);
        nextShift = clamp(snappedTarget - drag.origPitch, -MAX_SHIFT, MAX_SHIFT);
      } else {
        nextShift = Math.round(nextShift * 100) / 100;
      }
      // 拖到靠近上下邊緣時自動微移視窗，音符不會被底邊或頂邊切掉。
      const targetMidi = drag.origPitch + nextShift;
      const span = hiMidi - loMidi;
      if (targetMidi < loMidi + 1.8) { loMidi = clamp(Math.floor(targetMidi - 2.5), 24, 108 - span); hiMidi = loMidi + span; }
      else if (targetMidi > hiMidi - 1.8) { hiMidi = clamp(Math.ceil(targetMidi + 2.5), 24 + span, 108); loMidi = hiMidi - span; }
      onAction({type: 'pitch', noteId: drag.noteId, shift: nextShift, merge: drag.key});
    } else if (drag.mode === 'body') {
      const dFrames = Math.round((dx / pxPerSec) * view.rate);
      onAction({type: 'move', noteId: drag.noteId, start: drag.origStart + dFrames, merge: drag.key});
    } else if (drag.mode === 'left') {
      const dFrames = Math.round((dx / pxPerSec) * view.rate);
      onAction({type: 'resize', noteId: drag.noteId, side: 'left', edge: drag.origStart + dFrames, merge: drag.key});
    } else if (drag.mode === 'right') {
      const dFrames = Math.round((dx / pxPerSec) * view.rate);
      onAction({type: 'resize', noteId: drag.noteId, side: 'right', edge: drag.origEnd + dFrames, merge: drag.key});
    }
  });

  const endDrag = e => {
    if (pan && (!e || e.pointerId === pan.pointer)) {
      const p = pan;
      pan = null;
      if (!p.moved && e?.type === 'pointerup' && view?.clip) {
        const g = geom();
        selId = null; selId2 = null;
        if (g) {
          const srcF = clamp(g.fromX(p.x0), view.clip.offset, view.clip.offset + view.clip.length);
          onAction({type: 'seek', frame: Math.round(view.clip.at + (srcF - view.clip.offset))});
        }
        updateToolbar(); draw();
      }
      return;
    }
    if (!drag) return;
    const wasMoved = drag.moved;
    drag = null;
    if (wasMoved) onAction({type: 'commit'});
    updateToolbar(); draw();
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  // 雙擊音符：快速吸附到最近半音（保留自然抖音）。
  canvas.addEventListener('dblclick', e => {
    if (!view?.clip || tool === 'split') return;
    const {x, y} = pointerCoords(e);
    const hit = hitTest(x, y);
    if (!hit) return;
    const targetShift = clamp(Math.round(hit.note.origPitch) - hit.note.origPitch, -MAX_SHIFT, MAX_SHIFT);
    selId = hit.note.id;
    onAction({type: 'pitch', noteId: hit.note.id, shift: Math.round(targetShift * 100) / 100});
  });

  canvas.addEventListener('wheel', e => {
    if (!view?.clip) return;
    e.preventDefault();
    if (e.ctrlKey) {
      const k = e.deltaY < 0 ? 1.25 : 0.8;
      pxPerSec = clamp(pxPerSec * k, 40, 600);
      clampScroll();
    } else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      scrollX += (d / pxPerSec) * view.rate;
      clampScroll();
    } else {
      const dSemi = e.deltaY > 0 ? -1.5 : 1.5;
      const span = hiMidi - loMidi;
      const nextLo = clamp(loMidi + dSemi, 24, 108 - span);
      loMidi = nextLo; hiMidi = nextLo + span;
    }
    draw();
  }, {passive: false});

  canvas.addEventListener('keydown', e => {
    if (!view?.clip || !selId) return;
    const n = noteById(selId);
    if (!n) return;
    const step = e.shiftKey ? 0.1 : 1;
    if (e.key === 'ArrowUp') { e.preventDefault(); onAction({type: 'pitch', noteId: n.id, shift: clamp(n.shift + step, -MAX_SHIFT, MAX_SHIFT)}); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); onAction({type: 'pitch', noteId: n.id, shift: clamp(n.shift - step, -MAX_SHIFT, MAX_SHIFT)}); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); onAction({type: 'move', noteId: n.id, start: n.start - Math.round(view.rate * 0.01)}); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); onAction({type: 'move', noteId: n.id, start: n.start + Math.round(view.rate * 0.01)}); }
    else if (e.key.toLowerCase() === 's') {
      e.preventDefault();
      const playSrc = view.playPos - view.clip.at + view.clip.offset;
      const minL = Math.round(MIN_NOTE_SEC * view.rate);
      const cut = playSrc > n.start + minL && playSrc < n.end - minL ? playSrc : Math.round((n.start + n.end) * 0.5);
      onAction({type: 'split', noteId: n.id, frame: cut});
    } else if (e.key.toLowerCase() === 'm') {
      const pair = mergePair();
      if (pair) { e.preventDefault(); onAction({type: 'merge', a: pair[0], b: pair[1]}); selId2 = null; }
    } else if (e.key === '0') {
      e.preventDefault();
      onAction({type: 'resetNote', noteId: n.id});
    }
  });

  bar.addEventListener('click', e => {
    const b = e.target.closest('button[data-pe]');
    if (!b || b.disabled) return;
    const act = b.dataset.pe;
    if (act === 'select') { tool = 'select'; updateToolbar(); draw(); }
    else if (act === 'split') { tool = tool === 'split' ? 'select' : 'split'; updateToolbar(); draw(); }
    else if (act === 'snap') { snapPitch = !snapPitch; updateToolbar(); }
    else if (act === 'merge') { const pair = mergePair(); if (pair) { onAction({type: 'merge', a: pair[0], b: pair[1]}); selId2 = null; } }
    else if (act === 'play') onAction({type: 'play'});
    else if (act === 'compare') onAction({type: 'compare'});
    else if (act === 'undo') onAction({type: 'undo'});
    else if (act === 'redo') onAction({type: 'redo'});
    else if (act === 'resetNote' && selId) onAction({type: 'resetNote', noteId: selId});
    else if (act === 'resetAll') { selId = null; selId2 = null; onAction({type: 'resetAll'}); }
    else if (act === 'zoomIn') { pxPerSec = clamp(pxPerSec * 1.35, 40, 600); clampScroll(); draw(); }
    else if (act === 'zoomOut') { pxPerSec = clamp(pxPerSec / 1.35, 40, 600); clampScroll(); draw(); }
    else if (act === 'fit') { fitView(); draw(); }
  });

  // 供自動測試定位特定音符的螢幕座標（唯讀，不影響使用者）
  function noteBox(noteId) {
    const g = geom(), n = noteById(noteId);
    if (!g || !n) return null;
    const r = canvas.getBoundingClientRect();
    const x0 = g.toX(n.start), x1 = g.toX(n.end), ym = g.toY(n.origPitch + n.shift);
    const halfH = clamp(g.rowH * 0.44, 6, 15);
    return {x: r.left + x0, y: r.top + ym - halfH, width: Math.max(6, x1 - x0), height: halfH * 2, cx: r.left + (x0 + x1) * 0.5, cy: r.top + ym, rowH: g.rowH, pxPerSec};
  }

  return {
    render, tick, draw, fitView, noteBox,
    setText(t) { S = t; },
    get selected() { return selId; },
    set selected(id) { selId = id; selId2 = null; updateToolbar(); draw(); },
    get tool() { return tool; },
    set tool(v) { tool = v; updateToolbar(); draw(); },
    get snapPitch() { return snapPitch; },
    set snapPitch(v) { snapPitch = !!v; updateToolbar(); }
  };
}
