# ScissorSound · 來源與授權 / Credits

蘇白改作，2026 年 12 月。程式採 [AGPLv3](../LICENSE)，無擔保。第三方部分保留各自條款，詳見 [NOTICE](../NOTICE)。GPLv3 部分依兩份授權第 13 條結合，仍適用 [GPLv3](licenses/GPL-3.0.txt)。[條文來源](https://github.com/spdx/license-list-data/blob/main/text/GPL-3.0-only.txt)。

|工具 / Tool|底稿、改動與原文 / Source and changes|
|---|---|
|Click Zapper|[Audacity 3.7.9](https://github.com/audacity/audacity/blob/Audacity-3.7.9/libraries/lib-builtin-effects/ClickRemovalBase.cpp) · GPL-2.0-or-later 選 v3。[串流偵測與插值](../core/click/NOTICE)|
|Room Shaver|[NARA-WPE v0.0.11](https://github.com/fgnt/nara_wpe/blob/v0.0.11/nara_wpe/wpe.py) · [MIT](../core/room/LICENSE.nara-wpe) · [共用預測及尾音保護](../core/room/NOTICE)|
|Tone Barber|[ZLEqualizer 1.4.2](https://github.com/ZL-Audio/ZLEqualizer/tree/ba876721091e6288a4e6b21ab4e7de29f066a810) · AGPLv3，保留係數程式，[重寫聲道儲存](../core/eq/NOTICE)|
|Space Inflater|[CloudSeedCore](https://github.com/GhostNoteAudio/CloudSeedCore/tree/deb21ded9eb7dad9b3ff94ce1ba96a963716594e) · [MIT](../core/space/LICENSE.CloudSeed) · [延遲與回授](../core/space/NOTICE)，保留檔頭和根授權兩種署名|
|Pitch Magnet|蘇白自行實作，AGPL-3.0-only · [演算法文獻](../core/magnet/NOTICE) · 磁鐵插畫 © 蘇白，CC BY 4.0|
|Loudness Bouncer|[libebur128 1.2.6](https://github.com/jiixyj/libebur128/tree/v1.2.6) · [MIT](../core/push/COPYING.libebur128)，改為八倍插值及三秒響度計量|
|Snake Silencer、Volume Babysitter、Vocal Squeezer|自製齒音削減、音量追蹤與壓縮。共用下列外掛底座|
|Cover Cooker|[Xirius 1.1.0-beta.52](https://github.com/tekalu1/xirius/tree/a28191d121a6f9e7bb4373b62a8ec1e809cc355d) · [MIT](../daw/licenses/Xirius-MIT.txt)，改寫時間軸、混音與路由。內含系列核心。[完整 Rust 相依版本、來源與條款](../daw/NOTICE) 及 [附錄](../daw/licenses/)|

Windows x64 外掛使用 [JUCE 8.0.4](https://github.com/juce-framework/JUCE/tree/51d11a2be6d5c97ccf12b4e5e827006e19f0555a) 的 AGPLv3 選項，內附 Steinberg VST3 SDK 選 GPLv3。[隨附原文](licenses/) 包含 JUCE、SDK、HarfBuzz（Old MIT）、SheenBidi（Apache-2.0）、libpng、zlib、IJG JPEG。JUCE.md 的相對連結以該版上游根目錄為準。This software is based in part on the work of the Independent JPEG Group.

Cover Cooker 使用 Rust VST3 主機。可選 MIT 的套件採 MIT，另保留 Apache-2.0、ISC、BSD、Unicode-3.0 附加條款。Symphonia 八個未修改模組依 MPL-2.0 散布，原始碼見 daw/NOTICE 各版 crates.io 連結，保留檔案層授權。參閱 [Mozilla FAQ](https://www.mozilla.org/en-US/MPL/2.0/FAQ/)。

圖像 © 蘇白 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)，改動見 NOTICE。Microsoft JhengHei、Arial Black 等由系統提供，未附字型檔。

測試訊號由腳本合成。[VocalSet 1.0](https://zenodo.org/records/1193957)（Wilkins、Seetharaman、Wahl、Pardo，CC BY 4.0）僅本機評測。另用的 WAV、FLAC 沒有隨附，未確認可轉發。驗證與製圖工具包含 [pluginval](https://github.com/Tracktion/pluginval/tree/v1.0.4)、[NumPy](https://numpy.org/)、[SciPy](https://scipy.org/)、[Pedalboard](https://github.com/spotify/pedalboard)、[FFmpeg](https://ffmpeg.org/)、[Pillow](https://python-pillow.org/)、[resvg-py](https://pypi.org/project/resvg-py/)，均不打包。
