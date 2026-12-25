// SPDX-License-Identifier: AGPL-3.0-only
// 背景執行緒：收到一段最長 30 秒的聲音和整條鏈的設定，處理完整段還回去。
// 每處理一小段就讓出一次，主畫面改了設定可以馬上叫停，換新的一輪。
import {Chain, Loudness, CHUNK, inputGain, match} from './engine.mjs';
import {tidy} from './tidy.mjs';

const compiled = {}, compileMs = {};
let current = 0;
const pause = () => new Promise(r => setTimeout(r));
self.onmessage = async ({data}) => {
  if (data.type === 'stop') { current = 0; return; }
  if (data.type !== 'render') return;
  const job = current = data.job;
  let chain = null;
  try {
    for (const [id, bytes] of Object.entries(data.modules ?? {})) {
      const start = performance.now();
      compiled[id] = await WebAssembly.compile(bytes);
      compileMs[id] = performance.now() - start;
    }
    const {rate, audio, slots} = data, channels = audio.length, frames = audio[0].length;
    for (const x of audio) tidy(x);
    const before = new Loudness(rate, channels);
    for (let i = 0; i < frames; i += CHUNK) before.add(audio.map(x => x.subarray(i, i + CHUNK)));
    if (!(before.value > -70) || before.peak < 1e-4) return self.postMessage({type: 'silent', job});
    const gain = inputGain(before.value), began = performance.now();
    chain = await Chain.open(compiled, rate, channels, slots);
    const total = frames + chain.latency;
    const work = audio.map(x => { const y = new Float32Array(total); y.set(x); tidy(y, gain); return y; });
    for (let i = 0; i < total; i += CHUNK) {
      chain.run(work.map(y => y.subarray(i, Math.min(total, i + CHUNK))));
      self.postMessage({type: 'progress', job, value: Math.min(1, (i + CHUNK) / total)});
      await pause();
      if (current !== job) return;
    }
    // 開頭是工具的延遲，剪掉之後才會跟原本對齊。
    const out = work.map(y => y.slice(chain.latency)), after = new Loudness(rate, channels);
    for (let i = 0; i < frames; i += CHUNK) after.add(out.map(x => x.subarray(i, i + CHUNK)));
    const known = {value: before.value, peak: before.peak}, done = {value: after.value, peak: after.peak};
    self.postMessage({
      type: 'done', job, audio: out, gain, latency: chain.latency, before: known, after: done, gains: match(known, done),
      ms: performance.now() - began, tools: chain.tools.map(t => ({id: t.id, ms: t.ms, latency: t.latency})), compile: {...compileMs}
    }, out.map(x => x.buffer));
  } catch (error) {
    self.postMessage({type: 'error', job, message: String(error?.message ?? error)});
  } finally {
    chain?.close();
  }
};
