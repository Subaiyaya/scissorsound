// SPDX-License-Identifier: AGPL-3.0-only
//! 發行檔與測試共用離線驗收流程。只在新建的空白資料夾產生合成訊號。
//! 不開啟使用者音檔、對話框、音訊裝置或外掛。
use super::*;
use std::{fs, time::Instant};
use surface::Surface;
use ui::{Act, App, LEFT, ROW, TOP};

pub fn finish(app: &mut App) -> Res<()> {
    let start = Instant::now();
    while app.busy.is_some() || app.active.is_some() {
        if start.elapsed().as_secs() >= 30 {
            return Err("背景工作逾時".into());
        }
        app.tick()?;
        std::thread::sleep(std::time::Duration::from_millis(3));
    }
    Ok(())
}
pub fn press(app: &mut App, target: Act) -> Res<()> {
    let (b, _) = app
        .hits
        .iter()
        .rev()
        .find(|(_, a)| *a == target)
        .ok_or_else(|| format!("找不到 {target:?}"))?;
    let (x, y) = (b.0 + b.2 / 2, b.1 + b.3 / 2);
    if app.hit(x, y) != Some(target) {
        return Err(format!("按鈕被遮住 {target:?}").into());
    }
    app.down(x, y, false)?;
    app.up(x, y)
}
pub fn run(dir: PathBuf) -> Res<(App, Surface)> {
    fs::create_dir(&dir)?;
    macro_rules! verify {
        ($cond:expr) => {
            if !$cond {
                return Err(concat!("流程檢查失敗，", stringify!($cond)).into());
            }
        };
    }
    let wav = |name: &str, hz: f32| -> Res<PathBuf> {
        let path = dir.join(name);
        let mut w = hound::WavWriter::create(
            &path,
            hound::WavSpec {
                channels: 1,
                sample_rate: RATE as u32,
                bits_per_sample: 16,
                sample_format: hound::SampleFormat::Int,
            },
        )?;
        for i in 0..3 * RATE {
            let phase = i as f32 * hz * std::f32::consts::TAU / RATE as f32;
            w.write_sample((phase.sin() * 4200.) as i16)?;
        }
        w.finalize()?;
        Ok(path)
    };
    let pr = project::Project::new(dir.join("song"))?;
    let mut app = App::new(std::ptr::null_mut(), dir.clone(), pr);
    let mut canvas = unsafe { surface::Surface::new(1280, 770, 1.)? };
    app.draw(&mut canvas);
    verify!(app.hit(840, 585) == Some(Act::Import));
    press(&mut app, Act::Settings)?;
    app.draw(&mut canvas);
    for i in 0..5 {
        verify!(app.hits.iter().any(|(_, a)| *a == Act::Configure(i)));
    }
    verify!(app.hit(895, 201) == Some(Act::ClosePanel));
    verify!(app.hit(50, 50) == Some(Act::Outside));
    verify!(app.hit(640, 385) == Some(Act::Idle));
    app.down(640, 385, false)?;
    app.up(640, 385)?;
    app.draw(&mut canvas);
    press(&mut app, Act::ClosePanel)?;
    app.draw(&mut canvas);
    verify!(app.hit(840, 585) == Some(Act::Import));
    press(&mut app, Act::Settings)?;
    app.draw(&mut canvas);
    app.down(50, 50, false)?;
    app.up(50, 50)?;
    app.draw(&mut canvas);
    verify!(app.hit(840, 585) == Some(Act::Import));
    press(&mut app, Act::Settings)?;
    verify!(app.dismiss());
    app.draw(&mut canvas);
    app.import(wav("backing.wav", 110.)?)?;
    finish(&mut app)?;
    app.draw(&mut canvas);
    verify!(app.hit(230, 75) == Some(Act::Record));
    let voice = codec::decode(&wav("voice.wav", 235.)?)?;
    app.active = Some(transport::Active::start(
        &app.pr,
        0,
        true,
        Default::default(),
        Some(voice),
    ));
    finish(&mut app)?;
    verify!(app.t == 3);
    app.draw(&mut canvas);
    let y = TOP + 2 * ROW + 45;
    verify!(app.hit(LEFT + 420, y) == Some(Act::Wave(3, 0)));
    app.down(LEFT + 420, y, false)?;
    app.up(LEFT + 420, y)?;
    press(&mut app, Act::Split)?;
    verify!(app.pr.song.tracks[3].clips.len() == 2);
    app.draw(&mut canvas);
    press(&mut app, Act::Chain)?;
    app.draw(&mut canvas);
    press(&mut app, Act::Cook(1))?;
    verify!(app.pr.song.tracks[0].key == Some(3));
    verify!(app.pr.song.tracks[MAIN].fx.len() == 1);
    app.draw(&mut canvas);
    let fy = TOP + 2 * ROW + 84;
    app.down(147, fy, false)?;
    app.motion(102, fy);
    app.up(102, fy)?;
    verify!(app.pr.song.tracks[3].db == -12.);
    app.act(Act::Undo)?;
    verify!(app.pr.song.tracks[3].db == 0.);
    app.draw(&mut canvas);
    press(&mut app, Act::Export)?;
    app.draw(&mut canvas);
    for i in 0..5 {
        verify!(app.hits.iter().any(|(_, a)| *a == Act::Render(i)));
    }
    verify!(app.dismiss());
    let path = dir.join("result.wav");
    app.export_mix(path.clone(), true);
    finish(&mut app)?;
    let out = codec::decode(&path)?;
    verify!(out.len() == RATE * 3);
    let (l, peak) = codec::measure(&out)?;
    verify!((l + 14.).abs() < 0.05 && 20. * peak.log10() <= -0.999);
    let (saved, pool) = media::load(&app.pr.dir)?;
    verify!(saved == app.pr.song);
    let mix = codec::mix(&saved, &pool, MAIN)?;
    let (wet_l, wet_tp) = codec::measure(&mix)?;
    let summary = serde_json::json!({
        "rate": RATE, "frames":out.len(), "vocal_clips":saved.tracks[3].clips.len(),
        "vocal_slots":saved.tracks[3].fx.len(),"sidechain":saved.tracks[0].key,
        "preset":recipes::NAMES[1], "mix_lufs":wet_l,"mix_dbtp":20.*wet_tp.log10(),
        "export_lufs":l,"export_dbtp":20.*peak.log10(),"simulated":true
    });
    app.draw(&mut canvas);
    canvas.snapshot(&dir.join("screen.bmp"))?;
    fs::write(dir.join("check.json"), serde_json::to_vec_pretty(&summary)?)?;
    Ok((app, canvas))
}
