# ScissorSound

學混音要花的時間跟錢，對大多數人來說真的太多了。所以我想開源一個專案，讓大家可以簡單混一下自己的人聲，邊用邊學一點基礎。哪天想要更進階的效果，再花錢找專業混音師就好。

壓齒音的是一條蛇，壓縮是一台榨汁機。畫成這樣是因為我比較記得住。總共 13 款，免費，開源。

網站：https://subaiyaya.github.io/scissorsound/

[**v1.0.0 已經放出來了，點這裡下載 Windows x64 版**](https://github.com/Subaiyaya/scissorsound/releases/tag/v1.0.0) · [安裝說明](README-INSTALL.txt) · [授權與來源](THIRD_PARTY_NOTICES.md)

蘇白（Subaiyaya）

## English

Learning to mix takes more time and money than most people can spare. So I wanted to open-source something that lets anyone do a simple vocal mix and pick up the basics along the way. If you want something fancier later on, you can always pay a professional mixing engineer.

The de-esser is a snake. The compressor is a juice press. I drew them that way because I remember pictures better than knob names. There are 13 tools, all free and open source.

[Download v1.0.0 for Windows x64](https://github.com/Subaiyaya/scissorsound/releases/tag/v1.0.0) · [Installation](README-INSTALL.txt) · [Licenses](THIRD_PARTY_NOTICES.md)

Subaiyaya

## 這包有什麼？

- [Cover Cooker](studio/daw) 是獨立錄音混音程式。
- [Pitch Rescuer](rescuer) 可以逐音調整音高和時間。[Pitch Magnet](studio/plugins/magnet) 用來即時修音。
- [八款效果器](studio/plugins) 有 Snake Silencer、Click Zapper、Room Shaver、Volume Babysitter、Vocal Squeezer、Tone Barber、Space Inflater、Loudness Bouncer。
- [Air Restorer](https://github.com/Subaiyaya/AirRestore) 用來補伴奏高頻，請到[獨立發布頁](https://github.com/Subaiyaya/AirRestore/releases/latest)下載。Hiss Hunter 是系列預告，本版沒有附。

## 從原始碼建置

使用 Windows x64、Visual Studio 2022 C++ 桌面開發工具、Windows SDK、CMake 3.24 以上、Git 與 Rust stable MSVC。在 x64 開發人員 PowerShell 從倉庫根目錄執行。JUCE 和 WORLD 由上游取得，版本分別固定在下列指令與 fetch.ps1。工具程式採 [AGPLv3](LICENSE)。

~~~powershell
git clone --depth 1 --branch 8.0.4 https://github.com/juce-framework/JUCE.git JUCE
cmake -S studio -B build-studio -G "Visual Studio 17 2022" -A x64 -DCT_VST3=ON "-DJUCE_DIR=$PWD/JUCE"
cmake --build build-studio --config Release
Push-Location rescuer
./fetch.ps1
cmake -S . -B ../build-rescuer -G "Visual Studio 17 2022" -A x64
cmake --build ../build-rescuer --config Release --target PT_VST3
Pop-Location
Push-Location studio/daw
cargo build --release --locked
Pop-Location
~~~

外掛成品在各建置目錄內的 *_artefacts/Release/VST3。獨立程式在 studio/daw/target/release/cover-daw.exe。若要匯出 MP3，請將發布包的獨立 lame.exe 放在程式旁。發布時將 Rust 相依套件的本機來源路徑改為相對診斷字串，程式碼區段未變動。

## 改網站的筆記

直接開 `index.html` 就能看，沒有建置步驟，也不會連到外部網站。推到 `main` 就會更新。

- 改完字要跑 `python tools/build.py`，不然新的字會變成系統字型。
- 樣式改 `tools/styles.src.css`，再跑 `python tools/build.py --css`。
- 換網域要改 `index.html` 的 `og:url`、`og:image`、`canonical`。
- 檢查用 `python tools/check.py <截圖資料夾>`，不會開視窗也不會出聲。設 `SITE_URL` 就是測線上版。

素材和字型的授權在 [CREDITS.txt](CREDITS.txt)。
