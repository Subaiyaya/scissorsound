# ScissorSound 網頁試用版

**線上版：** https://subaiyaya.github.io/scissorsound/try/ · [English](#scissorsound-web-try-it)

30 秒小錄音室：用麥克風錄一段（最長 30 秒，時間到自己停）或丟一段歌聲，九款工具（含 Pitch Magnet）自己開關、排順序、轉參數，前後同音量比較，匯出 WAV。
`studio/core/` 九款 C++ 核心原封不動，各自編成一個 WebAssembly，用到才編譯，全部包進一個 `index.html`。
聲音只在瀏覽器裡處理，頁面的 CSP 設了 `connect-src 'none'`，想上傳也傳不出去。麥克風預設關掉降噪、回音消除與自動音量。

## 建置

需要 Linux（或 WSL）、g++、Node.js 22 以上、[Emscripten](https://github.com/emscripten-core/emsdk) 7.0.5。

~~~bash
git clone https://github.com/emscripten-core/emsdk.git ~/emsdk
~/emsdk/emsdk install 7.0.5 && ~/emsdk/emsdk activate 7.0.5
source ~/emsdk/emsdk_env.sh

cd studio
bash web/build.sh                                        # 產生 build-web/*.wasm 與原生比對程式
node web/app/build.mjs build-web ../try                  # 產生 ../try/index.html
~~~

只改文字或樣式的話，重跑最後一行就好。用到新的字要先跑 `python web/app/fonts.py 字型資料夾`
（需要 `pip install fonttools brotli`，字型檔名見 `fonts.py`）。

## 測試

都在 `studio/` 執行，全程不出聲。

~~~bash
node web/compare.mjs push eq glue ess ride click room space magnet   # 網頁版和原生版逐樣本比對（-simd 版同樣適用）
node web/chain-test.mjs 48000                            # 九款任意排列串起來、延遲與音量對齊
node web/app/build.mjs build-web build-web/site
npm i --no-save playwright@1.66.1 && npx playwright install chromium
node web/page-test.mjs chromium flow                     # 也可換成 edit、files、rec、looks、long
~~~

比對標準寫在 `tolerance.json`。測試訊號由程式合成，不含真人錄音。

## 檔案

- `app/`：頁面、樣式、三語文字（`lang.mjs`）、九款參數與一鍵情境（`tools.mjs`）、處理流程（`engine.mjs`、`worker.mjs`）、圖、字型與示範歌聲
- `host.mjs`：載入 WASM 並呼叫核心
- `native.cpp`、`native.mjs`、`compare.mjs`、`chain-test.mjs`、`page-test.mjs`：測試

## 授權

© 2026 蘇白（Subaiyaya）。程式採 [AGPL-3.0-only](../LICENSE)，無擔保。
插圖採 CC BY 4.0。示範歌聲、字型與上游程式見 [app/NOTICE.txt](app/NOTICE.txt)。

---

# ScissorSound web try-it

**Live:** https://subaiyaya.github.io/scissorsound/try/?lang=en

A 30-second mini studio: record up to 30 seconds from your mic (it stops by itself) or drop in a vocal, then switch, reorder and tweak nine tools including Pitch Magnet, compare at matched loudness and export a WAV.
The nine C++ cores from `studio/core/` are compiled unchanged, one WebAssembly module each, compiled on first use and packed into a single `index.html`.
Audio is processed in your browser only. The page's CSP has `connect-src 'none'`, so it can't upload anything.

**Build:** Linux or WSL, g++, Node.js 22+, Emscripten 7.0.5. Run the commands under [建置](#建置).
`build.sh` compiles the WASM, then `build.mjs` packs everything into `try/index.html`.

**Test:** run the commands under [測試](#測試). They compare the WASM with a native build sample by sample, then drive the page in a real, muted browser.

**Licence:** © 2026 Subaiyaya. Code is [AGPL-3.0-only](../LICENSE), no warranty. Drawings are CC BY 4.0.
Demo voice, fonts and upstream code are credited in [app/NOTICE.txt](app/NOTICE.txt).
