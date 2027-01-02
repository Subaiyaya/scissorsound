# 專案檔格式 v1（`scissorsound-studio-project`）

網頁版把它存在瀏覽器的 IndexedDB（草稿），桌機版之後可以直接存成檔案。格式由 `src/core/project.mjs` 的 `check()` 定義與檢查，任何讀進來的專案都先過這關。

## 外層（草稿儲存）

```json
{"sum": "<FNV-1a 32 位元，十六進位>", "saved": 1766660000000, "json": "<專案 JSON 字串>"}
```

`sum` 不符、`json` 解析失敗、`check()` 不過，或音檔不見／長度不對，都視為損壞：不硬開，原本的內容搬到 `broken:<時間>` 鍵保留。

## 專案

| 欄位 | 型別 | 說明 |
|---|---|---|
| `format` | `"scissorsound-studio-project"` | 固定 |
| `version` | `1` | 之後的版本在 `migrate()` 裡往上轉 |
| `name` | 字串 | 專案名稱，可空 |
| `rate` | `48000` | v1 固定 48 kHz，所有位置都以這個取樣率的樣本數表示 |
| `bpm` | 30–300 | 速度 |
| `beatsPerBar` | 整數 ≥ 1 | 每小節幾拍 |
| `countIn` | 整數 ≥ 0 | 錄音前的預備小節數 |
| `metronome` | 布林 | 監聽時要不要節拍器（永遠不進匯出） |
| `snap` | 布林 | 拖拉時對齊拍點 |
| `latencyMs` | -1000–1000 | 錄音延遲補償，錄好的聲音往前挪這麼多 |
| `limiter` | 布林 | 主輸出安全限幅（超過 -0.3 dBFS 才動作） |
| `tracks` | 陣列 | 剛好 1 條 `backing`，最多 4 條 `vocal` |
| `sources` | 物件 | 音檔中繼資料：`{編號: {frames, channels(1/2), name}}` |

## 音軌

`{id, kind: "backing"|"vocal", name, color, wave, vol(dB, -60–12), pan(-1–1), mute, solo, arm, bypassAll, preset, open, chain, clips}`

- `chain`：`[{id: 工具, on, values: {參數: 數字}}]`，順序就是處理順序；同一款工具一條鏈只能一次。工具與參數範圍和 `web/app/tools.mjs`（也就是 `studio/core`）一致。
- `preset`：目前套用的一鍵情境名稱，改過任何東西就變 `null`。`open`：面板目前打開哪個工具（不影響聲音）。

## 片段

`{id, source, at, offset, length, name, tune?}`，全部是樣本數：

- `at`：放在時間軸的位置；`offset`：從音檔第幾個樣本開始；`length`：長度。
- `tune`（選填，僅人聲手動修音時出現）：`{notes: [{id, srcStart, srcEnd, start, end, origPitch, shift}]}`，全部使用音檔相對樣本座標，移動或修剪片段時非破壞式保留；未手動編輯或重設後省略，舊專案完全相容。
- 必須 `offset + length ≤ sources[source].frames`。
- 同一軌重疊時，陣列後面的片段蓋過前面的。剪過的邊（不是音檔原本頭尾）播放時加 2 ms 淡入淡出。

## 音檔本體

不放在專案 JSON 裡。草稿中每個音檔一個鍵 `src:<編號>`，內容是 32 位元浮點、**逐聲道接在一起**（先整條左聲道，再整條右聲道），長度必須等於 `frames × channels × 4` 位元組。音檔一旦建立就不再修改（剪輯只改片段的數字），所以復原永遠拿得回聲音。

## 版本規則

- 只新增欄位且有合理預設值：版本不變，`migrate()` 補值。
- 意思改變或欄位移除：`version` +1，`migrate()` 要能把舊版轉成新版；看不懂的未來版本一律拒絕，不猜。
