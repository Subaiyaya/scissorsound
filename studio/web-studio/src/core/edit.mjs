// SPDX-License-Identifier: AGPL-3.0-only
// 剪輯動作。每個都直接改傳進來的專案複本（由 Doc.change 提供），不碰畫面或瀏覽器。
import {newId, findClip, track, vocalTrack, slot, presetChain, MAX_VOCALS} from './project.mjs';
import {defaults} from '../../../web/app/tools.mjs';
import {initClipTune, setNoteShift, moveNoteTiming, resizeNoteTiming, splitClipNote, mergeClipNotes, resetSingleNote, resetAllClipTune} from './tune.mjs';

const MIN = 64; // 片段最短 64 個樣本，避免剪出看不到也點不到的碎片

export function addSource(p, id, meta) { p.sources[id] = {...meta}; }
export function addClip(p, trackId, source, at, name = '') {
  const s = p.sources[source], c = {id: newId('c'), source, at: Math.max(0, Math.round(at)), offset: 0, length: s.frames, name};
  track(p, trackId).clips.push(c);
  return c;
}
// 重錄或把新片段放上去：同一軌被蓋住的部分要剪掉，不留在下面。
export function overwrite(p, trackId, clip) {
  const t = track(p, trackId), a = clip.at, b = clip.at + clip.length, keep = [];
  for (const c of t.clips) {
    if (c === clip) continue;
    const s = c.at, e = c.at + c.length;
    if (e <= a || s >= b) { keep.push(c); continue; }
    if (s < a) keep.push({...c, length: a - s});
    if (e > b) keep.push({...c, ...(s < a && c.tune ? {tune: structuredClone(c.tune)} : {}), id: s < a ? newId('c') : c.id, at: b, offset: c.offset + (b - s), length: e - b});
  }
  t.clips = [...keep.filter(c => c.length >= 1), clip];
}
export function moveClip(p, clipId, at, trackId = null) {
  const f = findClip(p, clipId);
  if (!f) return false;
  f.clip.at = Math.max(0, Math.round(at));
  if (trackId && trackId !== f.track.id) {
    const to = track(p, trackId);
    if (!to) return false;
    f.track.clips = f.track.clips.filter(c => c !== f.clip);
    to.clips.push(f.clip);
  }
}
export function splitClip(p, clipId, frame) {
  const f = findClip(p, clipId);
  if (!f) return false;
  const c = f.clip, k = Math.round(frame) - c.at;
  if (k < MIN || c.length - k < MIN) return false;
  const right = {...c, ...(c.tune ? {tune: structuredClone(c.tune)} : {}), id: newId('c'), at: c.at + k, offset: c.offset + k, length: c.length - k};
  c.length = k;
  f.track.clips.splice(f.track.clips.indexOf(c) + 1, 0, right);
  return right;
}
// 拉片段左邊或右邊，只改看得到的範圍，音檔本身不動（拉回去就恢復）。
export function trimClip(p, clipId, side, frame) {
  const f = findClip(p, clipId);
  if (!f) return false;
  const c = f.clip, total = p.sources[c.source].frames, x = Math.round(frame);
  if (side === 'start') {
    const start = Math.max(c.at - c.offset, Math.min(c.at + c.length - MIN, x));
    const d = start - c.at;
    c.at += d; c.offset += d; c.length -= d;
  } else {
    c.length = Math.max(MIN, Math.min(total - c.offset, x - c.at));
  }
  if (c.at < 0) { c.offset -= c.at; c.length += c.at; c.at = 0; }
}
export function deleteClip(p, clipId) {
  const f = findClip(p, clipId);
  if (!f) return false;
  f.track.clips = f.track.clips.filter(c => c !== f.clip);
}
export function addVocal(p) {
  const n = p.tracks.filter(t => t.kind === 'vocal').length;
  if (n >= MAX_VOCALS) return false;
  const t = vocalTrack(n);
  p.tracks.push(t);
  return t;
}
export function removeTrack(p, id) {
  const t = track(p, id);
  if (!t || t.kind === 'backing') return false;
  p.tracks = p.tracks.filter(x => x !== t);
}
export function setTrack(p, id, values) { Object.assign(track(p, id), values); }

// 工具鏈
const tool = (p, id, toolId) => track(p, id).chain.find(s => s.id === toolId);
export function applyPreset(p, id, name) {
  const t = track(p, id);
  t.chain = presetChain(name); t.preset = name; t.bypassAll = false;
  t.open = t.chain.some(s => s.id === 'eq') ? 'eq' : t.chain[0]?.id ?? null;
}
export function toggleTool(p, id, toolId) { const s = tool(p, id, toolId); s.on = !s.on; track(p, id).preset = null; }
export function setParam(p, id, toolId, key, value) { tool(p, id, toolId).values[key] = value; track(p, id).preset = null; }
export function resetTool(p, id, toolId) { tool(p, id, toolId).values = defaults(toolId); track(p, id).preset = null; }
export function addTool(p, id, toolId, at = null) {
  const t = track(p, id);
  if (t.chain.some(s => s.id === toolId)) return false;
  t.chain.splice(at ?? t.chain.length, 0, slot(toolId));
  t.open = toolId; t.preset = null;
}
export function removeTool(p, id, toolId) {
  const t = track(p, id), i = t.chain.findIndex(s => s.id === toolId);
  if (i < 0) return false;
  t.chain.splice(i, 1);
  if (t.open === toolId) t.open = t.chain[Math.min(i, t.chain.length - 1)]?.id ?? null;
  t.preset = null;
}
export function moveTool(p, id, from, to) {
  const t = track(p, id);
  if (from === to || from < 0 || to < 0 || from >= t.chain.length || to >= t.chain.length) return false;
  const [s] = t.chain.splice(from, 1);
  t.chain.splice(to, 0, s);
  t.preset = null;
}
// 整軌往前（負）或往後（正）挪一點點，補手機錄音慢半拍用。先動音檔裡的起點，片段位置不變；音檔前面不夠了才移片段。
export function nudgeTrack(p, id, frames) {
  const d = Math.round(frames);
  for (const c of track(p, id).clips) {
    const total = p.sources[c.source].frames, offset = Math.min(total - MIN, c.offset - d);
    if (offset < 0) { c.at -= offset; c.offset = 0; } else c.offset = offset;
    c.length = Math.min(c.length, total - c.offset);
  }
}

// 手動逐音修音（非破壞式，每個片段獨立保存）
function vocalClip(p, clipId, detectedNotes = null) {
  const f = findClip(p, clipId);
  if (!f || f.track.kind !== 'vocal') return null;
  if (detectedNotes && !f.clip.tune) initClipTune(f.clip, detectedNotes);
  return f;
}
export function tuneSetPitch(p, clipId, noteId, shift, detectedNotes = null) {
  const f = vocalClip(p, clipId, detectedNotes);
  return f ? setNoteShift(f.clip, noteId, shift) : false;
}
export function tuneMoveNote(p, clipId, noteId, newStart, detectedNotes = null) {
  const f = vocalClip(p, clipId, detectedNotes);
  return f ? moveNoteTiming(f.clip, noteId, newStart, p.sources[f.clip.source].frames) : false;
}
export function tuneResizeNote(p, clipId, noteId, side, edgeFrame, detectedNotes = null) {
  const f = vocalClip(p, clipId, detectedNotes);
  return f ? resizeNoteTiming(f.clip, noteId, side, edgeFrame, p.sources[f.clip.source].frames, p.rate) : false;
}
export function tuneSplitNote(p, clipId, noteId, outFrame, detectedNotes = null, trackAnalysis = null) {
  const f = vocalClip(p, clipId, detectedNotes);
  return f ? splitClipNote(f.clip, noteId, outFrame, p.rate, trackAnalysis) : false;
}
export function tuneMergeNotes(p, clipId, noteIdA, noteIdB, detectedNotes = null, trackAnalysis = null) {
  const f = vocalClip(p, clipId, detectedNotes);
  return f ? mergeClipNotes(f.clip, noteIdA, noteIdB, trackAnalysis) : false;
}
export function tuneResetNote(p, clipId, noteId) {
  const f = vocalClip(p, clipId);
  return f ? resetSingleNote(f.clip, noteId) : false;
}
export function tuneResetClip(p, clipId) {
  const f = vocalClip(p, clipId);
  return f ? resetAllClipTune(f.clip) : false;
}
