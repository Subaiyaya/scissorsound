// SPDX-License-Identifier: AGPL-3.0-only
// 24-bit PCM WAV，寫法和 /try/ 相同（四捨五入、超過滿刻度就夾住）。
export function wav24(channels, rate) {
  const ch = channels.length, frames = channels[0].length, size = frames * ch * 3;
  const out = new Uint8Array(44 + size + (size & 1)), head = new DataView(out.buffer);
  const word = (o, s) => [...s].forEach((c, i) => out[o + i] = c.charCodeAt(0));
  word(0, 'RIFF'); head.setUint32(4, 36 + size + (size & 1), true); word(8, 'WAVEfmt '); head.setUint32(16, 16, true);
  head.setUint16(20, 1, true); head.setUint16(22, ch, true); head.setUint32(24, rate, true);
  head.setUint32(28, rate * ch * 3, true); head.setUint16(32, ch * 3, true); head.setUint16(34, 24, true);
  word(36, 'data'); head.setUint32(40, size, true);
  let clipped = 0;
  for (let j = 0, o = 44; j < frames; ++j) for (let c = 0; c < ch; ++c) {
    const s = Math.round(channels[c][j] * 8388608), v = Math.max(-8388608, Math.min(8388607, s));
    if (v !== s) ++clipped;
    out[o++] = v; out[o++] = v >> 8; out[o++] = v >> 16;
  }
  return {bytes: out, clipped};
}
// 一段一段寫的版本：先開好整個檔案，write(channels, at) 把第 at 個樣本起的一段填進去。數值寫法和 wav24 完全一樣。
export function wav24Writer(frames, ch, rate) {
  const size = frames * ch * 3, bytes = new Uint8Array(44 + size + (size & 1)), head = new DataView(bytes.buffer);
  const word = (o, s) => [...s].forEach((c, i) => bytes[o + i] = c.charCodeAt(0));
  word(0, 'RIFF'); head.setUint32(4, 36 + size + (size & 1), true); word(8, 'WAVEfmt '); head.setUint32(16, 16, true);
  head.setUint16(20, 1, true); head.setUint16(22, ch, true); head.setUint32(24, rate, true);
  head.setUint32(28, rate * ch * 3, true); head.setUint16(32, ch * 3, true); head.setUint16(34, 24, true);
  word(36, 'data'); head.setUint32(40, size, true);
  const w = {bytes, clipped: 0, write(channels, at) {
    for (let j = 0, o = 44 + at * ch * 3; j < channels[0].length; ++j) for (let c = 0; c < ch; ++c) {
      const s = Math.round(channels[c][j] * 8388608), v = Math.max(-8388608, Math.min(8388607, s));
      if (v !== s) ++w.clipped;
      bytes[o++] = v; bytes[o++] = v >> 8; bytes[o++] = v >> 16;
    }
  }};
  return w;
}
export function readWav24(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), ch = v.getUint16(22, true), rate = v.getUint32(24, true);
  const frames = v.getUint32(40, true) / ch / 3, out = Array.from({length: ch}, () => new Float32Array(frames));
  for (let j = 0, o = 44; j < frames; ++j) for (let c = 0; c < ch; ++c, o += 3) out[c][j] = ((bytes[o] | bytes[o + 1] << 8 | bytes[o + 2] << 16) << 8 >> 8) / 8388608;
  return {rate, channels: out};
}
