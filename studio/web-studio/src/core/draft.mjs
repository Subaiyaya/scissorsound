// SPDX-License-Identifier: AGPL-3.0-only
// 自動存草稿。只依賴一個很小的鍵值介面 kv：get(key)、put(key, value)、del(key)、keys()，
// 瀏覽器用 IndexedDB 實作，桌機版可以換成檔案，測試用記憶體版本（可以模擬空間不足、資料壞掉）。
// 寫入順序：先寫新的音檔，再一次換掉專案，最後才刪掉沒人用的音檔。中途失敗，上一份草稿仍然完整。
import {migrate, usedSources} from './project.mjs';

export const KEY = 'project';
const SRC = 'src:';

export function checksum(s) { // FNV-1a 32 位元，抓得到截斷或改壞，不是加密用途
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; ++i) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16);
}
const planar = channels => { const n = channels[0].length, a = new Float32Array(n * channels.length); channels.forEach((c, i) => a.set(c, i * n)); return a.buffer; };
function unplanar(buffer, channels, frames) {
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength !== channels * frames * 4) return null;
  const all = new Float32Array(buffer);
  return Array.from({length: channels}, (_, c) => all.slice(c * frames, (c + 1) * frames));
}

export class StorageError extends Error {
  constructor(code, cause) { super(code); this.code = code; this.cause = cause; }
}
const classify = e => e?.code && e instanceof StorageError ? e : new StorageError(e?.name === 'QuotaExceededError' || /quota/i.test(e?.message ?? '') ? 'quota' : 'write', e);

export class DraftStore {
  constructor(kv) { this.kv = kv; this.stored = null; this.queue = Promise.resolve(); }
  async storedSources() {
    if (!this.stored) this.stored = new Set((await this.kv.keys()).filter(k => k.startsWith(SRC)).map(k => k.slice(SRC.length)));
    return this.stored;
  }
  // audio(id) 回傳那個音檔的 Float32Array[]。一次只存一份：兩次存檔交錯的話，
  // 新的那次可能刪掉舊的那次正要用的音檔，所以排隊依序做。
  save(project, audio) {
    const run = this.queue.then(() => this.saveNow(project, audio));
    this.queue = run.catch(() => {});
    return run;
  }
  async saveNow(project, audio) {
    try {
      const need = usedSources(project), have = await this.storedSources();
      for (const id of need) if (!have.has(id)) {
        const a = audio(id);
        if (!a) throw new StorageError('missing-audio');
        await this.kv.put(SRC + id, planar(a));
        have.add(id);
      }
      const p = {...project, sources: Object.fromEntries([...need].map(id => [id, project.sources[id]]))};
      const json = JSON.stringify(p);
      await this.kv.put(KEY, JSON.stringify({sum: checksum(json), saved: Date.now(), json}));
      for (const id of [...have]) if (!need.has(id)) { await this.kv.del(SRC + id); have.delete(id); }
      return {bytes: json.length};
    } catch (e) { this.stored = null; throw classify(e); }
  }
  // 回傳 {empty: true}、{project, audio: Map}，或 {error, reason}（壞掉的草稿會先搬到 broken: 開頭的鍵，不會被新草稿蓋掉）。
  async load() {
    let raw;
    try { raw = await this.kv.get(KEY); } catch (e) { return {error: 'read', reason: String(e?.message ?? e)}; }
    if (raw === undefined || raw === null) return {empty: true};
    const bad = async reason => {
      try { await this.kv.put(`broken:${Date.now()}`, raw); await this.kv.del(KEY); } catch { /* 搬不動就留在原處 */ }
      return {error: 'corrupt', reason};
    };
    let project;
    try {
      const w = JSON.parse(raw);
      if (typeof w?.json !== 'string' || checksum(w.json) !== w.sum) return bad('checksum');
      project = migrate(w.json);
    } catch (e) { return bad(String(e?.message ?? e)); }
    const audio = new Map();
    for (const id of usedSources(project)) {
      const m = project.sources[id];
      let buf;
      try { buf = await this.kv.get(SRC + id); } catch (e) { return {error: 'read', reason: String(e?.message ?? e)}; }
      const a = unplanar(buf, m.channels, m.frames);
      if (!a) return bad(`音檔 ${id} 不見或長度不對`);
      audio.set(id, a);
    }
    return {project, audio};
  }
  async clear() {
    for (const k of await this.kv.keys()) if (k === KEY || k.startsWith(SRC)) await this.kv.del(k);
    this.stored = new Set();
  }
}

// 測試與「瀏覽器不給存」時用的記憶體版本。quota：超過這麼多位元組就丟出 QuotaExceededError。
export class MemoryKV {
  constructor(quota = Infinity) { this.map = new Map(); this.quota = quota; this.failNext = 0; }
  size() { let n = 0; for (const v of this.map.values()) n += typeof v === 'string' ? v.length * 2 : v.byteLength; return n; }
  async get(k) { const v = this.map.get(k); return v instanceof ArrayBuffer ? v.slice(0) : v; }
  async put(k, v) {
    if (this.failNext > 0 && --this.failNext === 0) throw Object.assign(new Error('模擬寫入中斷'), {name: 'AbortError'});
    const old = this.map.get(k), add = (typeof v === 'string' ? v.length * 2 : v.byteLength) - (old ? (typeof old === 'string' ? old.length * 2 : old.byteLength) : 0);
    if (this.size() + add > this.quota) throw Object.assign(new Error('QuotaExceededError'), {name: 'QuotaExceededError'});
    this.map.set(k, v instanceof ArrayBuffer ? v.slice(0) : v);
  }
  async del(k) { this.map.delete(k); }
  async keys() { return [...this.map.keys()]; }
}
