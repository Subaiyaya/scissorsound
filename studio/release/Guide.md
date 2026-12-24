# ScissorSound · 使用手冊 / Quick guide

Windows x64 · v1.1.0 · 蘇白

關閉宿主，解壓縮下載的 ZIP。外掛請整個複製 .vst3 資料夾，再讓宿主重新掃描。寫入共用目錄可能需要管理員權限。保留隨附的授權文件。

Close your host and unzip the release ZIP. Copy the entire .vst3 bundle and rescan in your host. The shared folder may require administrator rights. Keep the included notices.

## Click Zapper

電蚊拍專打嘴裡的小啪聲，也能壓噴麥。  
Swat mouth clicks and soften plosives.

1. 選「原始設定」。  
   Start with the default preset.
2. 慢加修復量與噴麥抑制。  
   Raise repair and plosive reduction slowly.
3. 開「只聽移除聲」，聽到咬字就降靈敏度，再關掉。  
   Solo the removed sound, lower sensitivity if words leak through, then turn solo off.

**限制 / Limits**　48 kHz 延遲 12 ms，太敏感會削到子音。 12 ms latency at 48 kHz. High sensitivity can clip consonants.

**安裝 / Install**　`%CommonProgramFiles%\VST3\ScissorSound`

## Room Shaver

刮鬍刀刮短房間拖在字尾的回音。  
Shave room reflections off the ends of words.

1. 選「近講」。  
   Choose the close-mic preset.
2. 慢慢加去回音。  
   Increase room reduction gradually.
3. 字尾變薄就加人聲保護並減量。  
   If endings thin out, increase vocal protection and back off.

**限制 / Limits**　48 kHz 延遲約 21.3 ms，重手會傷顫音。 About 21.3 ms latency at 48 kHz. Excess reduction can disturb vibrato.

**安裝 / Install**　`%CommonProgramFiles%\VST3\ScissorSound`

## Snake Silencer

用紙夾夾住蛇嘴，讓刺耳的 S 聲退後一點。  
Clip the snake’s hiss to tame sharp S sounds.

1. 選「自然人聲」。  
   Choose the natural vocal preset.
2. 調最大削減與靈敏度。  
   Set maximum reduction and sensitivity.
3. 開「只聽削減」檢查，再關掉。  
   Solo the removed sound to check it, then exit solo.

**限制 / Limits**　太重會讓咬字含糊。 Too much reduction can cause a lisp.

**安裝 / Install**　`%CommonProgramFiles%\VST3\ScissorSound`

## Volume Babysitter

讓保母扶穩搖籃，把忽大忽小的人聲拉近。  
Rock uneven vocal phrases toward a steadier level.

1. 放在壓縮前。  
   Insert before compression.
2. 設定短時 RMS 目標及調整範圍。  
   Set the short-term RMS target and gain range.
3. 氣聲變大就提高底噪門檻。  
   Raise the noise threshold if breaths jump out.

**限制 / Limits**　反應太慢會漏掉短促的音量變化。 Slow response misses quick changes.

**安裝 / Install**　`%CommonProgramFiles%\VST3\ScissorSound`

## Vocal Squeezer

榨汁機把突出的音節壓回整句裡。  
Squeeze loud syllables into the rest of the line.

1. 調壓縮量。  
   Set compression.
2. 調起音與釋放。  
   Adjust attack and release.
3. 用混合推桿加回乾聲。  
   Blend the dry vocal back in.

**限制 / Limits**　外部側鏈需要宿主支援和路由。 External sidechain requires host routing support.

**安裝 / Install**　`%CommonProgramFiles%\VST3\ScissorSound`

## Tone Barber

理髮剪修掉突出的頻段，還能只在它冒出來時動剪。  
Trim a harsh frequency only when it sticks out.

1. 雙擊空白處加點。  
   Double-click empty space to add a band.
2. 左右拖頻率、上下拖增益、滾輪調寬度。  
   Drag across for frequency, vertically for gain and scroll for width.
3. 在動態頁設門檻與負動態量。  
   Set a threshold and negative dynamic amount.

**限制 / Limits**　動態量為零時只做靜態等化。 Zero dynamic amount leaves static EQ only.

**安裝 / Install**　`%CommonProgramFiles%\VST3\ScissorSound`

## Pitch Magnet (Live Pitch)

1. 在單一人聲軌選調性與音階。不確定時先用半音階，點鍵盤可自訂允許音。
2. 看「唱到」與「吸到」的差距。速度越小，音高越快靠攏。提高滑音彈性可保留抖音，提高長音穩定可讓尾音收穩。
3. 開啟移調後，混合 100% 只聽移調聲。低八度疊唱可試 −12 半音、混合 35%。直接拖移調或共振峰，開關會自己打開。
4. 右上角可以換語言（繁中、簡中、英、日、韓）和開全螢幕，按 Esc 離開。右下角可以拖拉放大縮小。滑過旋鈕時，中間會用白話說明它在做什麼。  
   Switch language or go fullscreen from the top right (Esc to leave), and drag the bottom-right corner to resize. Hover over a control and the middle of the window tells you what it does.

外掛固定延遲 10 ms，低音起音要先辨識週期。監聽總延遲還包括宿主與音效卡緩衝。使用 Cover Cooker 可搭配 ASIO 小緩衝。OBS 需支援 VST3 的版本，請實錄確認影音同步。

## Space Inflater

用打氣筒把乾聲周圍的空間撐開。  
Pump some space around a dry vocal.

1. 選「貼耳主唱」。  
   Start with the intimate lead preset.
2. 調大小與尾音長短。  
   Set size and decay.
3. 用遠近混入殘響。  
   Use distance to blend in reverb.

**限制 / Limits**　傳送軌用 100% 濕聲，否則會疊到乾聲。 On a send, use 100% wet to avoid doubling the dry signal.

**安裝 / Install**　`%CommonProgramFiles%\VST3\ScissorSound`

## Loudness Bouncer

讓白手套保全看住衝過音量上限的尖峰。  
Put a bouncer at the output to catch peaks.

1. 放母帶最後並設上限。  
   Insert last on the master and set the ceiling.
2. 慢加推入量，觀察真峰值與衰減。  
   Raise input drive while watching true peak and reduction.
3. 關閉原音對照，再量整首。  
   Exit original mode and measure the full export.

**限制 / Limits**　原音會取消限制，三秒 LUFS 不能代表整首。 Original mode bypasses limiting. Three-second LUFS is not integrated loudness.

**安裝 / Install**　`%CommonProgramFiles%\VST3\ScissorSound`

## Cover Cooker

把伴奏和人聲放進同一口鍋，錄完就能剪接、混音和匯出。  
Cook a backing track and vocal into a recorded, edited mix.

1. 執行 cover-daw.exe，放入伴奏。  
   Launch cover-daw.exe and import a backing track.
2. 選裝置，戴耳機錄音，空白鍵停止。  
   Choose devices, record with headphones and press Space to stop.
3. 按 S 剪開，調效果後匯出 WAV 或 FLAC。  
   Split with S, set effects and export WAV or FLAC.

**限制 / Limits**　一次錄一個輸入聲道，殘響須預留尾段，僅載入可信外掛。 One input channel per take. Leave room for reverb tails and load only trusted plug-ins.

**安裝 / Install**　`%LOCALAPPDATA%\Programs\ScissorSound\Cover Cooker`

[來源與授權 / Credits](Credits.md) · [安裝 / Install](Install.md)
