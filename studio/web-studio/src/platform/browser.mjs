// SPDX-License-Identifier: AGPL-3.0-only
// 平台介面（見 PLATFORM.md）：聲卡、麥克風、檔案、草稿儲存、背景運算全部從這裡進出。
// 這是唯一的實作（瀏覽器）。畫面、專案模型、復原都不直接碰這些 API，之後桌機版換掉這一個檔就好。
const blobUrl = (code, type = 'text/javascript') => URL.createObjectURL(new Blob([code], {type}));

// IndexedDB 包成 get/put/del/keys。
function idb(name = 'scissorsound-studio', store = 'draft') {
  return new Promise((resolve, reject) => {
    let req;
    try { req = indexedDB.open(name, 1); } catch (e) { return reject(e); }
    req.onupgradeneeded = () => req.result.createObjectStore(store);
    req.onerror = () => reject(req.error ?? new Error('indexedDB'));
    req.onblocked = () => reject(new Error('indexedDB blocked'));
    req.onsuccess = () => {
      const db = req.result;
      const run = (mode, fn) => new Promise((ok, bad) => {
        let tx;
        try { tx = db.transaction(store, mode); } catch (e) { return bad(e); }
        const r = fn(tx.objectStore(store));
        tx.oncomplete = () => ok(r?.result);
        tx.onabort = tx.onerror = () => bad(tx.error ?? r?.error ?? new Error('transaction'));
      });
      resolve({
        get: k => run('readonly', s => s.get(k)),
        put: (k, v) => run('readwrite', s => s.put(v, k)).then(() => undefined),
        del: k => run('readwrite', s => s.delete(k)).then(() => undefined),
        keys: () => run('readonly', s => s.getAllKeys()).then(k => k.map(String))
      });
    };
  });
}

// phone：手機瀏覽器（尤其 iOS）另外要顧的事：靜音鍵、麥克風與喇叭切換、解碼不必先開聲卡、螢幕別睡著。
export function browserPlatform({wasm, code, test = {}, phone = false}) {
  let ctx = null, mixer = null, recorder = null, mic = null, micSource = null, loop = null;
  const listeners = {mixer: new Set(), recorder: new Set()};
  const workers = new Map();
  let serial = 0, awake = null;
  // iOS 16.4 起：playback 讓靜音鍵不會把聲音關掉，要錄音時得先換成 play-and-record。
  const session = type => { if (phone && navigator.audioSession) try { navigator.audioSession.type = type; } catch { /* 舊版沒有這個值 */ } };

  const audio = {
    get rate() { return ctx?.sampleRate ?? 48000; },
    get running() { return ctx?.state === 'running'; },
    async start() {
      if (ctx) { if (ctx.state !== 'running') await ctx.resume(); return; }
      if (!window.AudioContext || !window.AudioWorkletNode) throw Object.assign(new Error('old'), {code: 'old'});
      session('playback');
      ctx = new AudioContext({sampleRate: 48000, latencyHint: 'interactive'});
      if (phone) ctx.resume().catch(() => {}); // iOS 要在手指按下的當下就叫醒，等模組載完才叫會太晚
      // 專案與時間軸都是 48 kHz；瀏覽器不給的話，位置會全部算錯，寧可不開。
      if (ctx.sampleRate !== 48000) { ctx.close(); ctx = null; throw Object.assign(new Error('rate'), {code: 'rate'}); }
      await ctx.audioWorklet.addModule(blobUrl(code.mixer));
      await ctx.audioWorklet.addModule(blobUrl(code.recorder));
      mixer = new AudioWorkletNode(ctx, 'ss-mixer', {numberOfInputs: 0, outputChannelCount: [2]});
      if (test.gain !== undefined) { const g = ctx.createGain(); g.gain.value = test.gain; mixer.connect(g).connect(ctx.destination); } else mixer.connect(ctx.destination);
      recorder = new AudioWorkletNode(ctx, 'ss-recorder', {numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1]});
      const sinkGain = ctx.createGain(); sinkGain.gain.value = 0; recorder.connect(sinkGain).connect(ctx.destination); // 讓它一直被處理，但不出聲
      mixer.port.onmessage = e => listeners.mixer.forEach(f => f(e.data));
      recorder.port.onmessage = e => listeners.recorder.forEach(f => f(e.data));
      if (ctx.state !== 'running') await ctx.resume();
    },
    toMixer(m, transfer = []) { mixer?.port.postMessage(m, transfer); },
    toRecorder(m) { recorder?.port.postMessage(m); },
    onMixer(f) { listeners.mixer.add(f); return () => listeners.mixer.delete(f); },
    onRecorder(f) { listeners.recorder.add(f); return () => listeners.recorder.delete(f); },
    // 瀏覽器自己報的延遲（毫秒），通常偏小，只當初始值。
    guessMs() {
      const input = mic?.getAudioTracks()[0]?.getSettings?.().latency ?? 0;
      return Math.round(((ctx?.outputLatency ?? 0) + (ctx?.baseLatency ?? 0) + input) * 1000);
    },
    // 麥克風：預設關掉降噪、回音消除、自動音量。測試時可以用延遲線把播放接回來當麥克風（不碰真的麥克風）。
    async openMic({processing = false} = {}) {
      await audio.start();
      if (test.loopback !== undefined) {
        if (!loop) { loop = ctx.createDelay(5); loop.delayTime.value = test.loopback / ctx.sampleRate; mixer.connect(loop).connect(recorder); }
        return {label: 'loopback'};
      }
      if (mic && mic.processing === processing && mic.getAudioTracks()[0]?.readyState === 'live') return {label: mic.getAudioTracks()[0].label};
      audio.closeMic();
      session('play-and-record');
      if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error('mic'), {code: window.isSecureContext === false ? 'nosecure' : 'nomic'});
      try {
        mic = await navigator.mediaDevices.getUserMedia({audio: {echoCancellation: processing, noiseSuppression: processing, autoGainControl: processing, channelCount: {ideal: 1}}})
          // 有些手機瀏覽器不收這些細項：退一步，只要有麥克風就好。
          .catch(e => { if (phone && (e?.name === 'OverconstrainedError' || e?.name === 'TypeError')) return navigator.mediaDevices.getUserMedia({audio: true}); throw e; });
      } catch (e) {
        session('playback');
        throw Object.assign(new Error('mic'), {code: e?.name === 'NotAllowedError' || e?.name === 'SecurityError' ? 'denied' : 'nomic'});
      }
      mic.processing = processing;
      micSource = ctx.createMediaStreamSource(mic);
      micSource.connect(recorder);
      // iOS 跳出詢問視窗時會暫停聲卡，允許之後要再叫醒一次。
      if (phone && ctx.state !== 'running') await Promise.race([ctx.resume().catch(() => {}), new Promise(r => setTimeout(r, 1000))]);
      return {label: mic.getAudioTracks()[0]?.label ?? ''};
    },
    closeMic() {
      micSource?.disconnect(); micSource = null;
      mic?.getTracks().forEach(t => t.stop()); mic = null;
      session('playback');
    },
    micMissing: () => test.loopback === undefined && !navigator.mediaDevices?.getUserMedia,
    // 錄音、播放、匯出時別讓手機自己關螢幕（關了麥克風和聲卡都會停）。
    async keepAwake(on) {
      try {
        if (!on) { const w = awake; awake = null; await w?.release(); }
        else if (!awake || awake.released) awake = await navigator.wakeLock?.request('screen') ?? null;
      } catch { awake = null; }
    }
  };

  const files = {
    // 回傳 File 陣列；使用者取消就是空陣列。
    pick({accept = 'audio/*,.wav,.mp3,.m4a', multiple = false} = {}) {
      return new Promise(resolve => {
        const input = Object.assign(document.createElement('input'), {type: 'file', accept, multiple});
        input.onchange = () => { resolve([...input.files]); if (phone) input.remove(); };
        input.oncancel = () => { resolve([]); if (phone) input.remove(); };
        if (phone) { input.hidden = true; document.body.append(input); } // iOS 沒掛在頁面上的選檔鈕，選完有時收不到通知
        input.click();
      });
    },
    // 解碼成 48 kHz（和專案一樣），回傳 Float32Array[]。
    async decode(file) {
      // 手機：用離線的解碼器，不必等聲卡醒來（iOS 選檔時會把聲卡停掉）。
      if (phone) {
        const b = await new OfflineAudioContext(2, 1, 48000).decodeAudioData(await file.arrayBuffer());
        return Array.from({length: Math.min(2, b.numberOfChannels)}, (_, c) => b.getChannelData(c).slice());
      }
      await audio.start();
      const data = await file.arrayBuffer();
      const b = await ctx.decodeAudioData(data);
      return Array.from({length: Math.min(2, b.numberOfChannels)}, (_, c) => b.getChannelData(c).slice());
    },
    save(name, bytes, type = 'audio/wav') {
      const a = document.createElement('a'), url = URL.createObjectURL(new Blob([bytes], {type}));
      a.href = url; a.download = name;
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    },
    // 手機的分享面板（存到檔案、傳到別的 App）。不支援就回傳 null，畫面只留下載鈕。
    shareable(name, bytes, type = 'audio/wav') {
      try { const f = new File([bytes], name, {type}); return navigator.canShare?.({files: [f]}) ? () => navigator.share({files: [f]}) : null; } catch { return null; }
    }
  };

  const storage = {
    async open() { if (test.noStorage) throw new Error('storage disabled for test'); return idb(); },
    async persist() { try { return await navigator.storage?.persist?.(); } catch { return false; } },
    async estimate() { try { return await navigator.storage?.estimate?.(); } catch { return null; } }
  };

  // 一軌一個背景執行緒，同時算好幾軌。
  const workerFor = track => {
    let w = workers.get(track);
    if (!w) {
      w = {worker: new Worker(blobUrl(code.worker)), jobs: new Map()};
      w.worker.postMessage({type: 'wasm', modules: wasm});
      w.worker.onmessage = ({data: m}) => {
        const job = w.jobs.get(m.serial);
        if (!job) return;
        if (m.type === 'progress') return job.progress(m.value);
        if (m.type === 'preview') return job.preview(m.patch);
        w.jobs.delete(m.serial);
        // 閒置就收掉背景執行緒，把它占的記憶體還回去（下次要用再開，編譯核心不到 0.1 秒）。
        // 留著存檔點的那軌（正在編輯）多等 2 分鐘，其他 5 秒。
        if (m.type === 'done') w.keeps = m.result.kept >= 0;
        clearTimeout(w.idle);
        if (!w.jobs.size) w.idle = setTimeout(() => { if (!w.jobs.size) renderer.drop(track); }, w.keeps ? 120000 : 5000);
        if (m.type === 'done') job.resolve(m.result);
        else if (m.type === 'cancelled') job.reject({cancelled: true});
        else job.reject(new Error(m.message));
      };
      workers.set(track, w);
    }
    return w;
  };
  const renderer = {
    // 同時算幾軌：依裝置記憶體與核心數決定（瀏覽器回報的記憶體最多 8 GB）。每軌九款全開時一軌約多用 300 MB。
    parallel: Math.max(1, Math.min((navigator.hardwareConcurrency || 2) - 1, (navigator.deviceMemory ?? 4) >= 8 && !phone ? 2 : 1)),
    render({track, rate, audio: input, slots, input: inputId, keepAt, preview, onPreview, stale, progress}) {
      if (!slots.length) { renderer.forget(track); return Promise.resolve({audio: input, meters: {}, latency: 0, gain: 1, tools: [], ms: 0}); }
      const w = workerFor(track), id = ++serial;
      clearTimeout(w.idle);
      return new Promise((resolve, reject) => {
        w.jobs.set(id, {resolve, reject, progress: v => { if (!stale()) progress(v); }, preview: p => { if (!stale()) onPreview?.(p); }});
        w.worker.postMessage({type: 'render', serial: id, rate, audio: input, slots, input: inputId, keepAt, preview}, input.map(x => x.buffer));
      });
    },
    // 不再編輯這軌：沒在算就直接收掉背景執行緒（連存檔點一起放掉）。
    forget(track) { const w = workers.get(track); if (!w) return; if (w.jobs.size) w.worker.postMessage({type: 'forget'}); else renderer.drop(track); },
    drop(track) { const w = workers.get(track); if (w) { clearTimeout(w.idle); w.worker.terminate(); workers.delete(track); } }
  };

  return {audio, files, storage, renderer, kind: 'browser'};
}
