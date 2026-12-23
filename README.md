# ScissorSound 官網

https://subaiyaya.github.io/scissorsound/

Website for ScissorSound, free and open-source vocal tools by Subaiyaya. The tools themselves are planned for 2027-01-13. This repository only holds the site for now.

這裡目前只有網站，工具本體預定 2027-01-13 公開。

純靜態網站，沒有建置步驟，沒有外部請求。直接開 `index.html` 就能看。

- **首發當天**：改 `app.js` 最上面的 `RELEASE`，填入總倉與安裝檔網址。同時檢查 `index.html` 路線圖與「先跟你說清楚」是否仍正確。
- **部署**：把這個資料夾的內容放到 GitHub Pages 或 Cloudflare Pages 的根目錄。建置指令留空，輸出目錄填 `/`。
- **換網域時**：更新 `index.html` 的 `og:url`、`og:image`、`canonical`。
- **改文字後**：執行 `python tools/build.py`，重建字型子集，否則新字會變成系統字型。
- **改樣式**：編輯 `tools/styles.src.css`，再執行 `python tools/build.py --css`。
- **驗收**：`python tools/check.py <截圖資料夾>`，全程靜音無頭。設定環境變數 `SITE_URL` 就改測線上版。

署名：蘇白（Subaiyaya）。素材與字型授權見 `CREDITS.txt`。
