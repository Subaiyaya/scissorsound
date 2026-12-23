# Pitch Rescuer · 使用手冊 / Quick guide

Windows x64 · v1.0.0 · 蘇白

關閉宿主，解壓縮下載的 ZIP。外掛請整個複製 .vst3 資料夾，再讓宿主重新掃描。寫入共用目錄可能需要管理員權限。保留隨附的授權文件。

Close your host and unzip the release ZIP. Copy the entire .vst3 bundle and rescan in your host. The shared folder may require administrator rights. Keep the included notices.

## 救生圈 / Lifebuoy

把走音的單音人聲撈回音準，也能挪動進拍時間。  
Throw a lifebuoy to a drifting solo vocal and adjust its timing.

1. 插在獨唱軌，按擷取並播放，停止後回到原處。  
   Insert on solo vocals, capture during playback, stop and rewind.
2. 選調後一鍵修音，或上下拖音高、左右改時間。  
   Choose a key and tune the take or drag vertically for pitch and horizontally for time.
3. 按住原音比較，關掉循環及原音再匯出。  
   Hold Original to compare, then disable looping and Original before export.

### 框選、調音與檢視

- Shift 拖音符以十分之一速度微調。↑↓ 移半音，加 Shift 移 10 音分，加 Ctrl 移八度。←→ 選音，S 切換剪刀，M 合併，Enter 對齊，Esc 先退出剪刀。Ctrl+Z 復原，Ctrl+Y 或 Ctrl+Shift+Z 重做。
- 從空白處按住左鍵拖曳即可框選。Shift 或 Ctrl 點音符可加減選，Shift 拖曳可增減框內音符，有選取時 Ctrl 拖曳空白也可增減。Ctrl+A 全選，Esc 取消。
- 拖選取音符可整批上下調音高、左右移時間。Alt 拖曳同時移動兩軸。雙擊選取中的音符，會依各自曲線中心對齊最近的調內音。調整強度、拉平或按方向鍵皆套用於選取群組，一次復原整批。分割或合併只改編輯範圍，聲音保持原樣。
- 滾輪上下捲動，Shift＋滾輪左右捲動。Ctrl＋滾輪縮放時間，Alt＋滾輪縮放音高。Ctrl+Alt 按住左鍵拖曳可自由縮放，向右放大時間、向下放大音高，錨點是按下的位置。
- 中鍵拖曳、Ctrl+Shift 拖曳可平移。未選取音符時，Ctrl 拖曳空白也能平移。Ctrl+0 適合選取範圍，無選取時顯示全曲。Ctrl+Shift+0 或雙擊左側音名欄，可回到整首。點下方概覽跳到指定位置。
- 新版外掛可讀 v2 與 v3，存回後為 v4。若仍需舊版，請先複製完整工程。

**限制 / Limits**　時間軸最長 10 分鐘，重錄只取代播放範圍，支援復原。立體聲混成單聲道。宿主須提供時間位置，移動原片段後重抓。工程會內含錄音。 Ten-minute timeline with mono mixdown. Recapture replaces the played range and supports undo. Requires host transport position. Recapture after moving audio. Projects embed the recording.

**安裝 / Install**　`%CommonProgramFiles%\VST3\ScissorSound`

[來源與授權 / Credits](Credits.md) · [安裝 / Install](Install.md)
