# ScissorSound 網頁翻唱錄音室

**線上版：** https://scissorsoundaudio.com/cover-studio/ · [English](#scissorsound-web-cover-studio)

1 軌伴奏＋最多 4 軌人聲：邊放伴奏邊錄（預備拍、節拍器、延遲補償）、匯入乾聲、剪接、靜音獨奏音量聲像，每軌掛九款工具與一鍵情境，自動存草稿，匯出立體聲 24-bit WAV。
九款核心和 `/try/` 共用（`studio/core` 編成 WebAssembly，`web/host.mjs`、`web/app/engine.mjs`、`tools.mjs`、`lang.mjs` 直接引用），全部包進一個 `index.html`。
聲音只在瀏覽器裡處理，頁面的 CSP 設了 `connect-src 'none'`，傳不出去。建議用電腦的 Chrome 或 Edge，手機會顯示說明頁。

## 建置

在 `studio/` 執行，需要 Node.js 22 以上，以及 `build-web/` 裡的九個 `*-simd.wasm`：

~~~bash
bash web/build.sh                                         # 有 Emscripten 7.0.5 時（見 web/README.md）
node web-studio/scripts/wasm-from-try.mjs ../try/index.html build-web   # 或從已發布的 /try/ 取出同一份核心
node web/chain-test.mjs 48000                             # 與原生版逐樣本比對（需要 build-web/render）
node web-studio/build.mjs build-web ../cover-studio       # 產生 ../cover-studio/index.html
~~~

## 測試

都不出聲，也不碰真的麥克風（瀏覽器測試用假裝置或把播放接回錄音的延遲線）。

~~~bash
node --test web-studio/tests/*.test.mjs                   # 引擎、剪輯模型、草稿、快速預覽
npm i --no-save playwright && node web-studio/tests/browser.mjs   # 真的瀏覽器操作一遍（預設找本機 Edge，EDGE=路徑可改）
~~~

## 檔案

- `src/core/`：不碰瀏覽器的部分（專案格式、剪輯、復原、時間軸、混音、渲染、延遲量測、草稿、WAV）
- `src/audio/`：播放與錄音的 AudioWorklet、背景渲染
- `src/platform/browser.mjs`：唯一碰聲卡、麥克風、檔案、儲存的地方（見 `PLATFORM.md`）
- `src/ui/`：畫面、工具鏈元件、五語文字（英日韓、繁中、簡中）、樣式
- `FORMAT.md`：專案檔格式 v1

## 授權

© 2026 蘇白（Subaiyaya）。程式採 [AGPL-3.0-only](../LICENSE)，無擔保；完整原始碼就在發布的 `index.html` 裡（沒有壓縮）。
插圖、字型與上游程式的授權見 [../web/app/NOTICE.txt](../web/app/NOTICE.txt)，頁面裡也附了全文。

---

# ScissorSound web cover studio

**Live:** https://scissorsoundaudio.com/cover-studio/

One backing track plus up to four vocal tracks: record over the backing (count-in, click, latency compensation), import dry vocals, edit, mute/solo/volume/pan, nine tools and one-tap situations per track, an auto-saved draft and stereo 24-bit WAV export.
It shares the nine WebAssembly cores and engine with `/try/` and is packed into one `index.html`. Audio never leaves the browser (`connect-src 'none'`). Best on desktop Chrome or Edge.

**Build and test:** see the commands above. **Licence:** © 2026 Subaiyaya, AGPL-3.0-only, no warranty; third-party notices in `../web/app/NOTICE.txt`.
