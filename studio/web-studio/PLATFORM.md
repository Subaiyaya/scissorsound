# 平台介面

畫面（`src/ui/`）、專案模型與復原（`src/core/`）都不直接碰瀏覽器的聲卡、麥克風、檔案、儲存。它們只透過一個 `platform` 物件。目前唯一的實作是 `src/platform/browser.mjs`；桌機版換一份實作就好，其他程式不用改。

```text
platform.audio
  start()                      開聲卡（48 kHz），載入播放與錄音兩個處理器
  toMixer(msg, transfer?)      送訊息給混音器：audio / remove / params / play / stop / probe
  onMixer(fn)                  收混音器訊息：started {ctx0} / meter / ended / stopped / probe-start / probe-end
  toRecorder(msg)              start / stop
  onRecorder(fn)               收錄音：first / chunk {first, data} / level / stopped
  openMic({processing})        開麥克風（預設關掉降噪、回音消除、自動音量）；失敗丟出 {code: denied|nomic|nosecure}
  closeMic()
  micMissing()                 這個瀏覽器根本沒有麥克風 API（手機 App 內建瀏覽器常見）
  keepAwake(on)                錄音、匯出時不讓手機關螢幕
  guessMs()                    系統自己報的延遲（只當參考）
platform.files
  pick({accept, multiple})     讓使用者選檔，回傳 File 陣列
  decode(file)                 解碼成 48 kHz 的 Float32Array[]
  save(name, bytes, type)      存檔（網頁是下載）
  shareable(name, bytes, type) 能用系統分享面板就回傳 () => Promise，不能就回傳 null
platform.storage
  open()                       回傳鍵值儲存 {get, put, del, keys}；不能用就丟錯（畫面會警告）
  persist(), estimate()
platform.renderer
  render({track, rate, audio, slots, stale, progress})   套工具鏈，回傳 {audio, meters, latency, ...}；被新設定取代時丟出 {cancelled: true}
```

訊息內容的規格就是 `src/audio/mixer.worklet.mjs` 與 `recorder.worklet.mjs`。時間一律用**聲卡時鐘的樣本數**（`currentFrame`），播放與錄音共用同一個時鐘，錄音擺位置靠它（`core/latency.mjs` 的 `placeTake`）。
