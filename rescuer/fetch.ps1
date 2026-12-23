$ErrorActionPreference='Stop'
New-Item -ItemType Directory -Force .local | Out-Null
foreach ($dep in @(
  @('JUCE','juce-framework/JUCE','ae9ad0d7bc5f7a96d11c69b23c1560132aadb99a'),
  @('world','mmorise/World','c794856b537758a3d300757db2e5e31685a822c2')
)) {
  $dir=".local/$($dep[0])"
  if (!(Test-Path "$dir/.git")) {
    git init $dir
    git -C $dir fetch --depth=1 "https://github.com/$($dep[1]).git" $dep[2]
    git -C $dir checkout --detach FETCH_HEAD
  }
  if ((git -C $dir rev-parse HEAD) -ne $dep[2]) { throw $dir }
}
$base='https://raw.githubusercontent.com/YuFeng926/OpenTune/d6800244b8b40e599bb719c11aae6347460ef576'
foreach($f in 'NOTICE.txt','NOTICE.zh-CN.txt','LICENSES/LICENSE-COMBINED.txt','Source/Utils/PitchUtils.h','Source/DSP/AutoTunePitchShifter.cpp','Source/DSP/AutoTunePitchShifter.h','Source/DSP/AutoTunePeriodDetector.h'){
  $path=".local/$(Split-Path $f -Leaf)"
  if (!(Test-Path $path)) { Invoke-WebRequest -UseBasicParsing "$base/$f" -OutFile $path }
}
