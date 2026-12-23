# 介面美術與字型

ScissorSound · Pitch Rescuer 拼貼美術由蘇白製作，採 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。原創素材與授權說明見設計包 design/素材來源與授權.md。介面沒有使用歌曲、客戶錄音或外部攝影作品。

- theme/rescue.svg、rip.svg、grain.png、fibres.png、scissors.svg 取自設計包 design/assets。保留原檔，顯示時按比例縮放。
- theme/homeLarge.jpg、homeSmall.jpg、editLarge.jpg、editSmall.jpg 由 tools/make_plates.py 使用 Playwright 和無頭 Chromium 在原創互動稿上隱藏按鈕及動態文字後，將救生圈、印刷紙、海面、譜線、紙纖維、膠帶與撕邊轉為兩倍解析度靜態圖層。編輯圖層移除音高區。程式另繪字標與控制項，不包含網頁執行環境或音訊。
- theme/medium.ttf、bold.ttf、heavy.ttf 為 Noto Sans TC 的 500、700、900 字重。theme/song.ttf 為 Noto Serif TC 900。由 tools/subset_ui.py 以 fontTools 從原始 Noto TC 可變字型產生固定字重，只保留介面內建字串需要的字形，檔案選擇器由系統顯示。兩款字型依 SIL OFL 1.1 散布。
- Noto Sans TC © 2014–2021 Adobe，保留字型名稱 Source，授權全文見 [OFL-NotoSansTC.txt](OFL-NotoSansTC.txt)。
- Noto Serif TC © 2012 Google Inc.，授權全文見 [OFL-NotoSerifTC.txt](OFL-NotoSerifTC.txt)。

散布程式時一併附上本檔和兩份 OFL 授權。
