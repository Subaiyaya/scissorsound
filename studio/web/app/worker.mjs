// SPDX-License-Identifier: AGPL-3.0-only
// 主畫面一次給一小段，處理完就還回去，長歌也不用在這裡放一整份。
import {Chain, Loudness, inputGain, match} from './engine.mjs';
import {tidy} from './tidy.mjs';

let job = null, bytes = null;
self.onmessage = async ({data}) => {
  try {
    if (data.type === 'load') { bytes = data.bytes; return; }
    if (data.type === 'start') {
      const {rate, channels} = data;
      job = {before: new Loudness(rate, channels), after: new Loudness(rate, channels), skip: 0, ...data};
      if (data.known) await open(data.known);
      else self.postMessage({type: 'measure'});
      return;
    }
    if (data.type === 'measure') {
      tidy(data.audio[0]); if (data.audio[1]) tidy(data.audio[1]);
      job.before.add(data.audio);
      self.postMessage({type: 'measured', index: data.index});
      return;
    }
    if (data.type === 'measured') {
      const {value, peak} = job.before;
      if (!(value > -70) || peak < 1e-4) self.postMessage({type: 'silent'});
      else await open({value, peak});
      return;
    }
    if (data.type === 'process') {
      const {audio} = data;
      for (const x of audio) tidy(x, job.gain);
      job.chain.run(audio);
      // 開頭是工具的延遲，剪掉之後才會跟原本對齊。
      const cut = Math.min(job.skip, audio[0].length);
      job.skip -= cut;
      const out = cut ? audio.map(x => x.slice(cut)) : audio;
      if (out[0].length) job.after.add(out);
      self.postMessage({type: 'processed', index: data.index, audio: out}, out.map(x => x.buffer));
      return;
    }
    if (data.type === 'finish') {
      const {value, peak} = job.after;
      self.postMessage({type: 'done', known: job.known, after: {value, peak}, gains: match(job.known, {value, peak})});
    }
  } catch (error) {
    self.postMessage({type: 'error', message: String(error?.message ?? error)});
  }
};
async function open(known) {
  job.known = known;
  job.gain = inputGain(known.value);
  job.chain = await Chain.open(bytes, job.rate, job.channels, job.scene);
  job.skip = job.chain.latency;
  self.postMessage({type: 'ready', known, latency: job.chain.latency});
}
