<div align="center">

**繁體中文** · [English](README.en.md)

# ScissorSound

歌錄好了，接下來怎麼辦？<br>一個錄音混音軟體，加一堆名字很鬧的人聲工具。免費，開源。

<p>
  <a href="https://github.com/Subaiyaya/scissorsound/releases/tag/v1.1.0"><img src="https://img.shields.io/badge/%E4%B8%8B%E8%BC%89-v1.1.0-C32B20?style=for-the-badge&labelColor=191815" alt="下載 v1.1.0"></a>
  <a href="https://subaiyaya.github.io/scissorsound/"><img src="https://img.shields.io/badge/%E5%AE%98%E7%B6%B2-ScissorSound-FFD045?style=for-the-badge&labelColor=191815" alt="官網"></a>
  <a href="README-INSTALL.txt"><img src="https://img.shields.io/badge/Windows-x64-16478C?style=for-the-badge&labelColor=191815" alt="Windows x64"></a>
  <a href="#工具總覽"><img src="https://img.shields.io/badge/VST3_+_DAW-195743?style=for-the-badge" alt="VST3 + DAW"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-AGPLv3-453B76?style=for-the-badge&labelColor=191815" alt="AGPLv3"></a>
</p>

<a href="https://github.com/Subaiyaya/scissorsound/releases/tag/v1.1.0"><img src="docs/images/hero.webp" width="100%" alt="Cover Cooker 混音畫面，旁邊貼著 Vocal Squeezer、Space Inflater 和 Pitch Magnet"></a>

</div>

## 為什麼做這個

學混音要花的時間跟錢，對大多數人來說真的太多了。

所以我想開源一個專案，讓大家可以簡單混一下自己的人聲，邊用邊學一點基礎。哪天想要更進階的效果，再花錢找專業混音師就好。

壓齒音的是一條蛇，壓縮是一台榨汁機。畫成這樣是因為我比較記得住。旁邊都有寫正式的叫法，用久了，混音教學就聽得懂了。

蘇白（Subaiyaya）

## 先在網頁上玩玩看

不想先下載的話，[網頁試用版](https://subaiyaya.github.io/scissorsound/try/)打開就能用。放一段自己的歌聲，或直接用示範的，選一個情境，再切換前後聽差在哪。

裡面是五款效果器的同一份核心程式：Volume Babysitter、Tone Barber、Snake Silencer、Vocal Squeezer、Loudness Bouncer。聲音只在你的瀏覽器裡處理，不會上傳。原始碼和建置方式在 [studio/web](studio/web)。

## 30 秒開始用

1. 到[下載頁](https://github.com/Subaiyaya/scissorsound/releases/tag/v1.1.0)抓 `ScissorSound-v1.1.0-Windows-x64.zip`，整包解壓縮。
2. 打開 `Cover Cooker` 資料夾裡的 `cover-daw.exe`。
3. 把伴奏拖進去，選好麥克風，按錄音。唱完按「一鍵完成整首」，它會先幫你掛好一組效果。

程式還沒簽章，Windows 可能會跳警告。不放心的話，下載頁有 `SHA256SUMS.txt` 可以核對。

**本來就有在用別的 DAW？** 先關掉它，把 `VST3` 裡的 `ScissorSound` 資料夾整個複製到 `C:\Program Files\Common Files\VST3\`，再打開重新掃描。這步需要管理員權限。Pitch Rescuer 也要裝到這裡，Cover Cooker 才找得到。

更新、移除和備份寫在[安裝說明](README-INSTALL.txt)。這版改了什麼，看[更新紀錄](CHANGELOG.md)。

## 工具總覽

| 名字 | 一般叫什麼 | 什麼時候用 |
|:-:|---|---|
| <img src="assets/art/daw.svg" width="64" alt=""><br>[**Cover Cooker**](studio/daw) | DAW | 放伴奏、錄人聲、剪一剪、混完匯出。錄翻唱夠用了。 |
| <img src="assets/art/magnet.svg" width="64" alt=""><br>[**Pitch Magnet**](studio/plugins/magnet) | Live Pitch | 邊唱邊修，走音會被吸回調上。介面有五種語言，可以全螢幕。 |
| <img src="assets/art/pitch.svg" width="64" alt=""><br>[**Pitch Rescuer**](rescuer) | Pitch | 錄完才發現有幾個字走音，一個一個拉回來。 |
| <img src="assets/art/ess.svg" width="64" alt=""><br>[**Snake Silencer**](studio/plugins/ess) | De-ess | ㄙ、ㄘ太刺耳，把蛇嘴夾起來就沒那麼嘶了。 |
| <img src="assets/art/click.svg" width="64" alt=""><br>[**Click Zapper**](studio/plugins/click) | De-click | 嘴巴的啪搭聲都錄進去了。電它。 |
| <img src="assets/art/room.svg" width="64" alt=""><br>[**Room Shaver**](studio/plugins/room) | De-reverb | 房間空空的，錄起來有回音。刮短一點。 |
| <img src="assets/art/ride.svg" width="64" alt=""><br>[**Volume Babysitter**](studio/plugins/ride) | Vocal Rider | 有幾句太小聲，有幾句太大聲，它幫你推音量。 |
| <img src="assets/art/glue.svg" width="64" alt=""><br>[**Vocal Squeezer**](studio/plugins/glue) | Comp | 有些字突然衝出來，把它榨回去。 |
| <img src="assets/art/eq.svg" width="64" alt=""><br>[**Tone Barber**](studio/plugins/eq) | EQ | 聲音悶悶的、太尖，或鼻音很重，就修掉一點。 |
| <img src="assets/art/space.svg" width="64" alt=""><br>[**Space Inflater**](studio/plugins/space) | Reverb | 人聲太乾，加一點空間。開大就變教堂。 |
| <img src="assets/art/push.svg" width="64" alt=""><br>[**Loudness Bouncer**](studio/plugins/push) | Limiter | 放在最後面，擋住太大聲的地方，不然會爆音。 |
| <img src="assets/art/cloud-a.webp" width="64" alt=""><br>[**Air Restorer**](https://github.com/Subaiyaya/AirRestore) | Hi-Freq Restore | 伴奏悶悶的，因為高音被切掉了。用這個補。（[另外下載](https://github.com/Subaiyaya/AirRestore/releases/latest)） |
| <img src="assets/art/noise.svg" width="64" alt=""><br>**Hiss Hunter** | Denoise | 冷氣聲、電腦風扇、底噪，拿網子撈一撈。（還沒做完，這包沒有） |

前 11 款都在同一包裡。每一款怎麼調、有什麼限制，寫在[效果器手冊](studio/release/Guide.md)和 [Pitch Rescuer 手冊](rescuer/release/Guide.md)。

## 打開長這樣

<img src="docs/images/plugins.webp" width="100%" alt="八款效果器和 Pitch Magnet 的剪紙拼貼介面">

<table>
<tr>
<td width="50%"><img src="docs/images/ess.webp" alt="Snake Silencer 正在壓齒音，亮色是被壓下來的地方"><br>Snake Silencer：亮色就是被壓下來的齒音。</td>
<td width="50%"><img src="assets/shots/pitch.webp" alt="Pitch Rescuer 的音符編輯畫面"><br>Pitch Rescuer：上下拖改音高，左右拖改時間。</td>
</tr>
</table>

想先聽聽看，[官網](https://subaiyaya.github.io/scissorsound/)有 Air Restorer 的前後對比可以切。

## 先講缺點

- 目前只有 Windows x64，Mac 還沒有。
- 只有 Pitch Magnet 可以切繁中、簡中、英文、日文、韓文，其他外掛的介面還是中文。Cover Cooker 可以切中文、英文、日文、韓文。
- 剛放出來，一定還有我沒遇到的問題。重要的錄音請先備份。

壞掉或有怪點子，[開個 issue](https://github.com/Subaiyaya/scissorsound/issues) 跟我說。用起來覺得不錯的話，幫我按顆星星，我會很開心。

## 給想自己動手的人

<details>
<summary><b>從原始碼建置</b></summary>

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

</details>

<details>
<summary><b>改網站的筆記</b></summary>

直接開 `index.html` 就能看，沒有建置步驟，也不會連到外部網站。推到 `main` 就會更新。

- `try/index.html` 是網頁試用版，由 [studio/web](studio/web) 產生，不要直接改。
- `docs/images/` 是 README 用的圖，網站沒有用到。
- 改完字要跑 `python tools/build.py`，不然新的字會變成系統字型。
- 樣式改 `tools/styles.src.css`，再跑 `python tools/build.py --css`。
- 換網域要改 `index.html` 的 `og:url`、`og:image`、`canonical`。
- 檢查用 `python tools/check.py <截圖資料夾>`，不會開視窗也不會出聲。設 `SITE_URL` 就是測線上版。

素材和字型的授權在 [CREDITS.txt](CREDITS.txt)。

</details>

## 授權

程式是 [AGPLv3](LICENSE)，可以用、可以改、可以傳給別人，改過的版本要散布的話，程式碼也得公開。插圖是 CC BY 4.0。Air Restorer 是 MIT。用到的第三方東西列在 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

VST is a trademark of Steinberg Media Technologies GmbH.
