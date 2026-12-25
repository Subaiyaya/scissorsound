<div align="center">

[繁體中文](README.md) · **English**

# ScissorSound

Recorded it. Now what?<br>A small DAW and a pile of vocal tools with silly names. Free and open source.

<p>
  <a href="https://github.com/Subaiyaya/scissorsound/releases/tag/v1.1.0"><img src="https://img.shields.io/badge/Download-v1.1.0-C32B20?style=for-the-badge&labelColor=191815" alt="Download v1.1.0"></a>
  <a href="https://subaiyaya.github.io/scissorsound/?lang=en"><img src="https://img.shields.io/badge/Website-ScissorSound-FFD045?style=for-the-badge&labelColor=191815" alt="Website"></a>
  <a href="README-INSTALL.txt"><img src="https://img.shields.io/badge/Windows-x64-16478C?style=for-the-badge&labelColor=191815" alt="Windows x64"></a>
  <a href="#the-tools"><img src="https://img.shields.io/badge/VST3_+_DAW-195743?style=for-the-badge" alt="VST3 + DAW"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-AGPLv3-453B76?style=for-the-badge&labelColor=191815" alt="AGPLv3"></a>
</p>

<a href="https://github.com/Subaiyaya/scissorsound/releases/tag/v1.1.0"><img src="docs/images/hero-en.webp" width="100%" alt="Cover Cooker mixing a song, with Vocal Squeezer, Space Inflater and Pitch Magnet pasted around it"></a>

</div>

## Why I made this

Learning to mix takes more time and money than most people can spare.

So I wanted to open-source something that lets anyone do a simple vocal mix and pick up the basics along the way. If you want something fancier later on, you can always pay a professional mixing engineer.

The de-esser is a snake. The compressor is a juice press. I drew them that way because I remember pictures better than knob names. The real term is always written next to it, so after a while mixing tutorials start to make sense.

Subaiyaya (蘇白)

## Try it in your browser first

Don't feel like downloading anything? The [web version](https://subaiyaya.github.io/scissorsound/try/?lang=en) just opens. Record 30 seconds from your mic, drop in a bit of your own singing or use the demo, pick a preset, and switch, reorder or tweak all nine tools including Pitch Magnet. Flip between before and after, then save a WAV.

It runs the same core code as five of the plug-ins: Volume Babysitter, Tone Barber, Snake Silencer, Vocal Squeezer and Loudness Bouncer. Your audio stays in your browser and is never uploaded. Source and build steps are in [studio/web](studio/web).

## Up and running in 30 seconds

1. Grab `ScissorSound-v1.1.0-Windows-x64.zip` from the [release page](https://github.com/Subaiyaya/scissorsound/releases/tag/v1.1.0) and extract the whole thing.
2. Open `cover-daw.exe` in the `Cover Cooker` folder.
3. Drop in a backing track, pick your mic, hit record. When you're done singing, click **Mix song** and it puts a full set of effects on for you.

The builds aren't signed yet, so Windows may throw a warning. There's a `SHA256SUMS.txt` on the release page if you want to check the file.

**Already have a DAW?** Close it, copy the whole `ScissorSound` folder from `VST3` into `C:\Program Files\Common Files\VST3\`, then open it and rescan. You'll need admin rights. Pitch Rescuer has to be installed there too, or Cover Cooker won't find it.

Updating, removing and backups are covered in the [install notes](README-INSTALL.txt). For what changed in this version, see the [changelog](CHANGELOG.md).

## The tools

| Name | Normally called | When you need it |
|:-:|---|---|
| <img src="assets/art/daw.svg" width="64" alt=""><br>[**Cover Cooker**](studio/daw) | DAW | Add a backing track, record, cut, mix, export. Enough for a cover. |
| <img src="assets/art/magnet.svg" width="64" alt=""><br>[**Pitch Magnet**](studio/plugins/magnet) | Live Pitch | Fixes your pitch while you sing. Five languages, goes fullscreen. |
| <img src="assets/art/pitch.svg" width="64" alt=""><br>[**Pitch Rescuer**](rescuer) | Pitch | A few notes are off in the recording? Drag them back one by one. |
| <img src="assets/art/ess.svg" width="64" alt=""><br>[**Snake Silencer**](studio/plugins/ess) | De-ess | S sounds that stab your ears. Clip the snake's mouth. |
| <img src="assets/art/click.svg" width="64" alt=""><br>[**Click Zapper**](studio/plugins/click) | De-click | Mouth clicks all over the take. Zap them. |
| <img src="assets/art/room.svg" width="64" alt=""><br>[**Room Shaver**](studio/plugins/room) | De-reverb | Echoey room. Shaves the echo down a bit. |
| <img src="assets/art/ride.svg" width="64" alt=""><br>[**Volume Babysitter**](studio/plugins/ride) | Vocal Rider | Some lines too quiet, some too loud. It rides the volume for you. |
| <img src="assets/art/glue.svg" width="64" alt=""><br>[**Vocal Squeezer**](studio/plugins/glue) | Comp | A word jumped out way too loud. Squeeze it back in. |
| <img src="assets/art/eq.svg" width="64" alt=""><br>[**Tone Barber**](studio/plugins/eq) | EQ | Muddy, too sharp, kind of nasal. Trim a bit off. |
| <img src="assets/art/space.svg" width="64" alt=""><br>[**Space Inflater**](studio/plugins/space) | Reverb | Dry vocals. Add some space, or crank it into a cathedral. |
| <img src="assets/art/push.svg" width="64" alt=""><br>[**Loudness Bouncer**](studio/plugins/push) | Limiter | Goes last. Holds back the loud peaks so it doesn't clip. |
| <img src="assets/art/cloud-a.webp" width="64" alt=""><br>[**Air Restorer**](https://github.com/Subaiyaya/AirRestore) | Hi-Freq Restore | For backing tracks that sound dull because the highs got cut. ([separate download](https://github.com/Subaiyaya/AirRestore/releases/latest)) |
| <img src="assets/art/noise.svg" width="64" alt=""><br>**Hiss Hunter** | Denoise | AC, computer fans, background hiss. Scoop it out. (not finished, not in this ZIP) |

The first 11 come in one ZIP. Settings and limits for each one are in the [effects guide](studio/release/Guide.md) and the [Pitch Rescuer guide](rescuer/release/Guide.md).

## What it looks like

<img src="docs/images/plugins.webp" width="100%" alt="Paper-collage screens of the eight effects and Pitch Magnet">

<table>
<tr>
<td width="50%"><img src="docs/images/ess.webp" alt="Snake Silencer turning down S sounds, shown in bright green"><br>Snake Silencer. The bright parts are the S sounds it turned down.</td>
<td width="50%"><img src="assets/shots/pitch.webp" alt="Pitch Rescuer note editor"><br>Pitch Rescuer. Drag up and down for pitch, sideways for timing.</td>
</tr>
</table>

If you'd rather listen first, the [website](https://subaiyaya.github.io/scissorsound/?lang=en) has a before/after of Air Restorer.

## The not-so-good bits

- Windows x64 only. No Mac version yet.
- Pitch Magnet speaks English, Traditional and Simplified Chinese, Japanese and Korean. The other plug-ins are still in Chinese only. Cover Cooker has English, Chinese, Japanese and Korean.
- It only just came out, so there are bound to be bugs I haven't hit. Back up recordings you care about.

If something breaks or you have a weird idea for a tool, [open an issue](https://github.com/Subaiyaya/scissorsound/issues). If you end up liking it, a star would make my day.

## Building it yourself

You need Windows x64, Visual Studio 2022 with the C++ desktop tools, the Windows SDK, CMake 3.24+, Git and Rust stable (MSVC). Run this from the repo root in an x64 developer PowerShell.

<details>
<summary><b>Build commands</b></summary>

~~~powershell
git clone --depth 1 --branch 8.0.4 https://github.com/juce-framework/JUCE.git JUCE
cmake -S studio -B build-studio -G "Visual Studio 17 2022" -A x64 -DCT_VST3=ON "-DJUCE_DIR=$PWD/JUCE"
cmake --build build-studio --config Release
Push-Location rescuer
./fetch.ps1
cmake -S . -B ../build-rescuer -G "Visual Studio 17 2022" -A x64
cmake --build ../build-rescuer --config Release --target PT_VST3
Pop-Location
Push-Location studio/daw
cargo build --release --locked
Pop-Location
~~~

The plug-ins end up in `*_artefacts/Release/VST3` inside each build folder. The app is `studio/daw/target/release/cover-daw.exe`. MP3 export needs the `lame.exe` from the release ZIP next to it.

</details>

## Licence

The code is [AGPLv3](LICENSE). Use it, change it, share it. If you share a changed version, share that code too. The drawings are CC BY 4.0, and Air Restorer is MIT. Third-party stuff is listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

VST is a trademark of Steinberg Media Technologies GmbH.
