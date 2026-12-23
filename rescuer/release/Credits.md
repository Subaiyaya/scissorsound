# Pitch Rescuer · 來源與授權 / Credits

蘇白改作，2026 年 12 月，無擔保。[AGPLv3](../LICENSE) · [NOTICE](../NOTICE.txt) · [上游版本與改動](../UPSTREAM.md) · [授權原文](../LICENSES/)

- [OpenTune 1.7.7](https://github.com/YuFeng926/OpenTune/tree/d6800244b8b40e599bb719c11aae6347460ef576) · AGPLv3。PitchUtils 改為固定 A4 = 440 Hz。變調器、週期偵測參照檔僅供測試，未採上游模型。
- [WORLD](https://github.com/mmorise/World/tree/c794856b537758a3d300757db2e5e31685a822c2) · [BSD 三條款](../LICENSES/WORLD.txt)。M. Morise 的包裝程式使用 [Ooura FFT](https://www.kurims.kyoto-u.ac.jp/~ooura/fft.html)，未連結 FFTW。上游 test/vaiueo2d.wav 僅本機量測，無單獨轉發授權確認。其餘測試含合成諧波，未附錄音。
- [JUCE 9.0.7](https://github.com/juce-framework/JUCE/blob/ae9ad0d7bc5f7a96d11c69b23c1560132aadb99a/JUCE.spdx.json) · AGPLv3。此版 VST3 SDK 採 MIT。HarfBuzz、LunaSVG、PlutoVG 採 MIT 類條款，SheenBidi 採 Apache-2.0，另附 libpng、zlib、IJG JPEG、libwebp 各自條款。This software is based in part on the work of the Independent JPEG Group.
- JUCE 的音訊格式模組預設啟用 Opus。保留 [Xiph.Org 的 Ogg、Opus、opusfile、libopusenc 授權及 IPR 說明](licenses/)，取自該版 modules/juce_audio_formats/codecs。不代表產品開放這些匯出格式。
- [拼貼、救生圈與字型](../LICENSES/Artwork.md) · 蘇白原創美術採 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)，轉圖及縮放。Noto Sans TC 和 Noto Serif TC 固定字重子集依 SIL OFL 1.1 散布，兩份 OFL 隨附。
- [NumPy](https://numpy.org/)、[SciPy](https://scipy.org/)、[fontTools](https://github.com/fonttools/fonttools)、[Playwright](https://playwright.dev/) 與 [Chromium](https://www.chromium.org/) 僅供測試或製稿，未隨外掛提供。
