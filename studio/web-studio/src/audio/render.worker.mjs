// SPDX-License-Identifier: AGPL-3.0-only
// 背景執行緒：一軌一個。收到新的設定，正在算的那輪下一段就停（不會把舊結果送回去）。
// 存檔點（某款工具之前的整段聲音）留在這裡，不來回搬。
import {TrackRenderer} from '../core/render.mjs';

const modules = {}, renderer = new TrackRenderer(modules);
let ready = Promise.resolve();
self.onmessage = async ({data: m}) => {
  // 編譯是非同步的，之後的工作要等它編完才能開始（不然會拿到還沒編好的核心）。
  if (m.type === 'wasm') { ready = Promise.all(Object.entries(m.modules).map(async ([id, bytes]) => { modules[id] = await WebAssembly.compile(bytes); })); return; }
  if (m.type === 'cancel') { renderer.cancel(m.serial); return; }
  if (m.type === 'forget') { renderer.forget(); return; }
  if (m.type !== 'render') return;
  const serial = m.serial;
  let last = 0;
  try {
    await ready;
    const r = await renderer.render({...m, onPreview: patch => self.postMessage({type: 'preview', serial, patch}, patch.data.map(x => x.buffer)),
      progress: v => { const now = performance.now(); if (now - last > 100 || v === 1) { last = now; self.postMessage({type: 'progress', serial, value: v}); } }});
    const transfer = [...new Set([...r.audio.map(x => x.buffer), ...Object.values(r.meters).filter(x => !renderer.cp || !Object.values(renderer.cp.meters).includes(x)).map(x => x.data.buffer)])];
    self.postMessage({type: 'done', serial, result: r}, transfer);
  } catch (e) {
    self.postMessage(e?.cancelled ? {type: 'cancelled', serial} : {type: 'error', serial, message: String(e?.message ?? e)});
  }
};
