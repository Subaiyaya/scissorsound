ScissorSound v1.1.0 | Windows x64 | 蘇白（Subaiyaya）
https://github.com/Subaiyaya/scissorsound/releases/tag/v1.1.0

1. 解壓縮整包 ZIP，放在有寫入權限的資料夾。程式未簽章。可用 PowerShell 執行
   Get-FileHash .\ScissorSound-v1.1.0-Windows-x64.zip -Algorithm SHA256
   與同一發布頁的 SHA256SUMS.txt 比對。
2. 保留 Cover Cooker 資料夾，雙擊 cover-daw.exe。匯出 MP3 需要旁邊的 lame.exe。
   先讀「快速開始.md」。別把自己的錄音或專案存進日後會刪除的資料夾。
3. 關掉 DAW。把 VST3 底下整個 ScissorSound 資料夾複製到
   C:\Program Files\Common Files\VST3\
   需要管理員權限。若已有舊版，請先備份到掃描路徑外。保留完整的 .vst3 資料夾。
   例如 C:\Program Files\Common Files\VST3\ScissorSound\Pitch Magnet.vst3\Contents
4. 重開 DAW、重新掃描 VST3。Cover Cooker 也會在這個位置找外掛。
   Pitch Rescuer 操作見 rescuer/release/Guide.md，其他工具見 studio/release/Guide.md。
   已經裝過 v1.0.0 的話，這版只有 Pitch Magnet.vst3 換新，換掉它就好。舊專案可以直接開。
5. 要移除時，先備份專案與錄音，關掉 DAW，移除這次複製的外掛和攜帶版。
   如果 DAW 提示缺少執行階段，請從 Microsoft 安裝 Visual C++ Redistributable x64。

Extract the ZIP to a writable folder. Launch Cover Cooker/cover-daw.exe and keep lame.exe beside it.
Close your host. Copy VST3/ScissorSound into C:\Program Files\Common Files\VST3\ and rescan.
Coming from v1.0.0? Only Pitch Magnet.vst3 changed, and your old projects still open.
Back up previous versions and projects first. Keep each .vst3 directory intact.
Unsigned Windows x64 builds. See LICENSE and THIRD_PARTY_NOTICES.md.
