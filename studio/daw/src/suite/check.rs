use super::*;
use std::fs;
use std::io::Write;

fn render(pr: &project::Project) -> Res<Vec<Frame>> {
    let mut g = Graph::new(&pr.song, &pr.pool)?;
    let mut pos = g.prime(0);
    let mut out = vec![[0.; 2]; pr.song.len()];
    for chunk in out.chunks_mut(211) {
        g.render(pos, chunk);
        pos += chunk.len()
    }
    if g.plugin_error
        || out.iter().flatten().any(|v| !v.is_finite())
        || !out.iter().flatten().any(|v| v.abs() > 0.001)
    {
        return Err("舊工程測試音訊無效".into());
    }
    Ok(out)
}

fn legacy(root: &Path, theme: &surface::Theme, log: &mut fs::File) -> Res<()> {
    let dir = root.join(format!("legacy-{}", media::id().trim_end_matches(".pcm")));
    let mut old = project::Project::new(dir.clone())?;
    let data: Vec<_> = (0..RATE * 2)
        .map(|i| {
            [
                0.19 * (i as f32 * 0.033).sin(),
                0.14 * (i as f32 * 0.063).cos(),
            ]
        })
        .collect();
    let (name, a) = codec::store(&dir, &data)?;
    let tr = old.insert(name, a, true, 0)?;
    let mut frozen = vec![];
    let mut count = 0;
    for id in 1..=8 {
        let p = fx::params(id);
        let mut vals: Vec<_> = p.iter().map(|x| x.3).collect();
        let (_, params) = (0..9)
            .find_map(|k| recipes::recipe(k).into_iter().find(|v| v.0 == id))
            .ok_or("找不到測試預設")?;
        for (idx, x) in params {
            vals[idx] = x
        }
        let mut slot = Insert::on(Effect::Core(id, vals));
        if id == 3 {
            slot.automation.insert(0, vec![(1500, 35.), (25500, 60.)]);
        }
        old.song.tracks[tr].fx.push(slot.clone());
        slot.bypass = true;
        frozen.push(slot);
        if installed(&theme.effects[id as usize]) {
            count += 1
        }
    }
    old.song.tracks[0].frozen = Some((vec![], frozen));
    old.save_now()?;
    let original = fs::read(dir.join("song.cook"))?;
    let dry = render(&old)?;
    drop(old);
    let mut pr = project::Project::open(dir.clone())?;
    let hint = reopen(&mut pr, root, theme)?;
    writeln!(
        log,
        "舊工程 {} 已安裝 {count}/8 提示 {hint:?}",
        dir.display()
    )?;
    if (count != 8) != hint.is_some() || fs::read(dir.join("song.cook"))? != original {
        return Err("警告或舊工程保護失敗".into());
    }
    for chain in [
        &pr.song.tracks[tr].fx,
        &pr.song.tracks[0].frozen.as_ref().unwrap().1,
    ] {
        for (i, slot) in chain.iter().enumerate() {
            let id = i as u32 + 1;
            if installed(&theme.effects[i + 1]) {
                if !matches!(&slot.effect,Effect::Vst(v) if core_id(&v.uid)==Some(id)&&vst::available(v))
                {
                    return Err(format!("插槽 {id} 未轉換").into());
                }
            } else if !matches!(&slot.effect,Effect::Core(k,_) if *k==id) {
                return Err("缺檔未退回內建".into());
            }
        }
    }
    if !pr.song.tracks[0]
        .frozen
        .as_ref()
        .unwrap()
        .1
        .iter()
        .all(|s| s.bypass)
    {
        return Err("旁通狀態遺失".into());
    }
    pr.save_now()?;
    let mut again = project::Project::open(dir)?;
    reopen(&mut again, root, theme)?;
    if pr.song != again.song {
        fs::write(root.join("reopened.json"),serde_json::to_vec(&again.song)?)?;
        return Err("重開設定不同".into());
    }
    let wet = render(&again)?;
    if dry.len() != wet.len() {
        return Err("輸出長度不同".into());
    }
    let peak = dry
        .iter()
        .flatten()
        .zip(wet.iter().flatten())
        .map(|(x, y)| (x - y).abs())
        .fold(0f32, f32::max);
    writeln!(
        log,
        "舊工程重開、凍結、旁通、自動化 {:?} {} 幀 peak={peak:.10}",
        again.song.tracks[tr].fx[2].automation,
        wet.len()
    )?;
    if peak > 1e-5 {
        return Err("舊工程音訊比對失敗".into());
    }
    Ok(())
}

pub fn check(root: &Path, dir: Option<PathBuf>) -> Res<()> {
    fs::create_dir_all(root)?;
    if let Some(dir) = dir {
        CHECK_DIR
            .set(dir.canonicalize()?)
            .map_err(|_| "重複指定測試路徑")?
    }
    let theme = surface::Theme::new();
    let mut log = fs::File::create(root.join("suite.txt"))?;
    let mut failed = false;
    for id in 1..=9 {
        let name = &theme.effects[id as usize];
        let label = surface::effect_name(name);
        for i in 0..4 {
            i18n::set(i);
            if i18n::tr(label) != label {
                return Err("四語外掛名稱不一致".into());
            }
        }
        i18n::set(0);
        writeln!(log, "{label} 四語一致 {:?}", path(name))?;
        if !installed(name) {
            writeln!(log, "{}", missing(name))?;
            continue;
        }
        let result = (|| -> Res<()> {
            let base = vst::scan(&path(name), root)?;
            for preset in 0..=9 {
                let mut values: Vec<_> = fx::params(id).iter().map(|p| p.3).collect();
                if preset < 9 {
                    let Some((_, params)) = recipes::recipe(preset).into_iter().find(|p| p.0 == id)
                    else {
                        continue;
                    };
                    for (j, v) in params {
                        values[j] = v
                    }
                }
                let slot = Insert::on(Effect::Core(id, values.clone()));
                let next = translate(id, &slot, base.clone())?;
                let Effect::Vst(state) = &next.effect else {
                    return Err("升級後不是外掛".into());
                };
                if preset == 9 {
                    let mut song = Song::default();
                    song.tracks[1].fx.push(slot);
                    if upgrade(&mut song, Some(&Song::default()), root, &theme)?.is_some()
                        || song.tracks[1].fx[0] != next
                    {
                        return Err("新插槽載入不符".into());
                    }
                }
                match compare(id, &values, state, preset % 3 == 1) {
                    Ok((lat, peak)) => writeln!(
                        log,
                        "{name} 預設 {preset} 參數 {} 延遲相同 {lat} 幀 peak={peak:.10}",
                        values.len()
                    )?,
                    Err(e) => {
                        writeln!(log, "失敗 {name} {preset} {e}")?;
                        failed = true
                    }
                }
            }
            Ok(())
        })();
        if let Err(e) = result {
            writeln!(log, "失敗 {name} {e}")?;
            failed = true
        }
    }
    if let Err(e) = legacy(root, &theme, &mut log) {
        writeln!(log, "失敗 {e}")?;
        failed = true
    }
    if failed {
        return Err("套件驗證未通過，詳見 suite.txt".into());
    }
    Ok(())
}
