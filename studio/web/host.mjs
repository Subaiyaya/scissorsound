// SPDX-License-Identifier: AGPL-3.0-only
// 不靠任何產生的膠水程式，瀏覽器和 Node 共用。
export async function load(bytes) {
  const module = bytes instanceof WebAssembly.Module ? bytes : await WebAssembly.compile(bytes);
  const imports = {};
  for (const {module: ns, name, kind} of WebAssembly.Module.imports(module)) {
    if (kind !== 'function') throw new Error(`未預期的匯入 ${ns}.${name}`);
    (imports[ns] ??= {})[name] = name === 'emscripten_notify_memory_growth'
      ? () => {}
      : () => { throw new Error(`核心中止：${ns}.${name}`); };
  }
  const {exports: wasm} = await WebAssembly.instantiate(module, imports);
  wasm._initialize?.();
  return wasm;
}

const text = new TextDecoder();
export class Tool {
  constructor(wasm, id) {
    this.wasm = wasm;
    this.call = (name, ...args) => wasm[`ct_${id}_${name}`](...args);
    this.handle = this.call('create');
    if (!this.handle) throw new Error('記憶體不足');
    const count = wasm.malloc(4), at = this.call('params', count);
    const view = new DataView(wasm.memory.buffer), n = view.getInt32(count, true);
    wasm.free(count);
    this.params = Array.from({length: n}, (_, i) => {
      const p = at + i * 32, name = view.getUint32(p, true);
      const bytes = new Uint8Array(wasm.memory.buffer);
      const f = k => view.getFloat32(p + k, true);
      return [text.decode(bytes.slice(name, bytes.indexOf(0, name))), f(12), f(16), f(20), f(24), view.getInt32(p + 28, true)];
    });
  }
  index(id) {
    const i = this.params.findIndex(p => p[0] === id);
    if (i < 0) throw new Error(`沒有參數 ${id}`);
    return i;
  }
  set(values = {}) {
    for (const [id, v] of Object.entries(values)) this.call('set_param', this.handle, this.index(id), v);
  }
  prepare(rate, block, channels) {
    if (!this.call('prepare', this.handle, rate, block, channels)) throw new Error('不支援的取樣率或聲道');
    Object.assign(this, {block, channels, latency: this.call('latency', this.handle)});
    this.list = this.wasm.malloc(8 + channels * block * 4);
    if (!this.list) throw new Error('記憶體不足');
  }
  // 就地處理。input 是每聲道一個 Float32Array。
  run(input, middle) {
    const {wasm, block, channels, list} = this, frames = input[0].length;
    const half = Math.floor(Math.floor(frames / 2) / block) * block;
    const at = c => list + 8 + c * block * 4;
    for (let i = 0; i < frames; i += block) {
      if (i === half) middle?.();
      const n = Math.min(block, frames - i);
      let heap = new Float32Array(wasm.memory.buffer);
      const pointers = new Uint32Array(wasm.memory.buffer, list, 2);
      for (let c = 0; c < channels; ++c) {
        pointers[c] = at(c);
        heap.set(input[c].subarray(i, i + n), at(c) / 4);
      }
      this.call('process', this.handle, list, n);
      if (heap.buffer !== wasm.memory.buffer) heap = new Float32Array(wasm.memory.buffer);
      for (let c = 0; c < channels; ++c) input[c].set(heap.subarray(at(c) / 4, at(c) / 4 + n), i);
    }
  }
  close() {
    this.wasm.free(this.list);
    this.call('destroy', this.handle);
  }
}
