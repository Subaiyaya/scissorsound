# ScissorSound

學混音要花的時間跟錢，對大多數人來說真的太多了。所以我想開源一個專案，讓大家可以簡單混一下自己的人聲，邊用邊學一點基礎。哪天想要更進階的效果，再花錢找專業混音師就好。

壓齒音的是一條蛇，壓縮是一台榨汁機。畫成這樣是因為我比較記得住。總共 13 款，免費，開源。

網站：https://subaiyaya.github.io/scissorsound/

**這個倉庫現在只有網站。** 工具還在測，預計 2027-01-13 放出來，沒弄好就會延後。目前只有 Windows x64。想先玩的話，[Air Restorer](https://github.com/Subaiyaya/AirRestore) 已經可以下載了，它是補伴奏高音用的。

蘇白

## English

Learning to mix takes more time and money than most people can spare. So I wanted to open-source something that lets anyone do a simple vocal mix and pick up the basics along the way. If you want something fancier later on, you can always pay a professional mixing engineer.

The de-esser is a snake. The compressor is a juice press. I drew them that way because I remember pictures better than knob names. There are 13 tools, all free and open source.

**This repo only has the website for now.** I'm still testing the tools. The plan is 2027-01-13, and if they aren't ready I'll push it back. Windows x64 only at the moment. If you want something to try today, [Air Restorer](https://github.com/Subaiyaya/AirRestore) is already out. It puts missing highs back into backing tracks.

Subaiyaya

## 改網站的筆記

直接開 `index.html` 就能看，沒有建置步驟，也不會連到外部網站。推到 `main` 就會更新。

- 工具發布那天，改 `app.js` 最上面的 `RELEASE`，順便看一下時程和缺點那兩段還對不對。
- 改完字要跑 `python tools/build.py`，不然新的字會變成系統字型。
- 樣式改 `tools/styles.src.css`，再跑 `python tools/build.py --css`。
- 換網域要改 `index.html` 的 `og:url`、`og:image`、`canonical`。
- 檢查用 `python tools/check.py <截圖資料夾>`，不會開視窗也不會出聲。設 `SITE_URL` 就是測線上版。

素材和字型的授權在 [CREDITS.txt](CREDITS.txt)。
