#[cfg(test)]
#[test]
fn wave_screens() -> Res<()> {
    let Some(folder) = std::env::var_os("COOK_WAVE_SCREEN") else {
        return Ok(());
    };
    let dir = PathBuf::from(folder);
    std::fs::create_dir_all(&dir)?;
    let mut pr = project::Project::new(dir.join("fixture"))?;
    let (f, a) = codec::store(&pr.dir, &vec![[0.1; 2]; RATE * 2])?;
    pr.insert(f, a, false, 0)?;
    let mut app = ui::App::new(std::ptr::null_mut(), dir.clone(), pr);
    app.enter_workspace()?;
    app.focus(0);
    for id in [3, 1, 4, 7, 2, 6, 8, 5] {
        let mut slot = Insert::on(Effect::Core(
            id,
            fx::params(id).into_iter().map(|p| p.3).collect(),
        ));
        slot.bypass = id == 1;
        app.pr.song.tracks[0].fx.push(slot);
    }
    for (i, code) in i18n::CODES.iter().enumerate() {
        i18n::set(i);
        for scale in [100, 150, 200] {
            let mut canvas = unsafe {
                surface::Surface::new(1280 * scale / 100, 800 * scale / 100, scale as f32 / 100.)?
            };
            for page in [0, 1] {
                app.page = page;
                app.draw(&mut canvas);
                canvas.snapshot(&dir.join(format!("{code}-{scale}-{page}.bmp")))?;
            }
        }
    }
    i18n::set(0);
    Ok(())
}
