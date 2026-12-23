use super::*;
pub const PITCH: &str = "Pitch Rescuer";
pub const PITCH_UID: &str = "ABCDEF019182FAEB5362417550745131";
pub fn path(name: &str) -> PathBuf {
    #[cfg(test)]
    if let Some(dir) = std::env::var_os("COOK_TEST_VST3") {
        return PathBuf::from(dir).join(format!("{name}.vst3"));
    }
    if let Some(dir) = CHECK_DIR.get() {
        return dir.join(format!("{name}.vst3"));
    }
    PathBuf::from(
        std::env::var_os("CommonProgramFiles")
            .unwrap_or_else(|| "C:/Program Files/Common Files".into()),
    )
    .join("VST3/ScissorSound")
    .join(format!("{name}.vst3"))
}
pub fn installed(name: &str) -> bool {
    vst3_host::discovery::get_vst3_binary_path(&path(name)).is_ok_and(|p| p.is_file())
}
pub fn core_id(uid: &str) -> Option<u32> {
    let id = uid
        .strip_prefix("ABCDEF019182FAEB4376746C4374303")?
        .parse()
        .ok()?;
    (1..=9).contains(&id).then_some(id)
}
type Curves = std::collections::BTreeMap<u32, Vec<(usize, f32)>>;

// 核心採參數索引和實際單位，VST3 採穩定的 ParamID 和 0..1。先建好整套再換插槽。
fn translate(id: u32, slot: &Insert, mut state: vst::State) -> Res<Insert> {
    if core_id(&state.uid) != Some(id) {
        return Err("外掛識別碼不符".into());
    }
    let spec = fx::params(id);
    let source = match &slot.effect {
        Effect::Core(_, values) if values.len() <= spec.len() => Some(values),
        Effect::Vst(_) => None,
        _ => return Err("參數數目不符".into()),
    };
    let mut out = slot.clone();
    let mut curves = Curves::new();
    let mut values = vec![];
    let mut seen = std::collections::HashSet::new();
    for (i, (name, min, max, default)) in spec.into_iter().enumerate() {
        let mut matches = state.params.iter_mut().filter(|p| p.1 == name);
        let p = matches.next().ok_or_else(|| format!("缺少參數 {name}"))?;
        if matches.next().is_some() || !seen.insert(p.0) || max <= min {
            return Err(format!("參數表不符 {name}").into());
        }
        let normalize = |v: f32| -> Res<f32> {
            if !(min..=max).contains(&v) {
                return Err(format!("參數超出範圍 {name}").into());
            }
            Ok((v - min) / (max - min))
        };
        let actual = |v: f32| -> Res<f32> {
            if !(0.0..=1.0).contains(&v) {
                return Err(format!("參數超出範圍 {name}").into());
            }
            Ok(min + v * (max - min))
        };
        let (from, to) = if let Some(source) = source {
            p.2 = normalize(source.get(i).copied().unwrap_or(default))? as f64;
            (i as u32, p.0)
        } else {
            values.push(actual(p.2 as f32)?);
            (p.0, i as u32)
        };
        if let Some(points) = slot.automation.get(&from) {
            let mut data = Vec::with_capacity(points.len());
            for &(at, v) in points {
                data.push((
                    at,
                    if source.is_some() {
                        normalize(v)?
                    } else {
                        actual(v)?
                    },
                ));
            }
            curves.insert(to, data);
        }
    }
    if curves.len() != slot.automation.len() {
        return Err("無法對應自動化參數".into());
    }
    out.automation = curves;
    out.effect = if source.is_some() {
        Effect::Vst(state)
    } else {
        if state.params.iter().any(|p| p.1 == "旁通" && p.2 >= 0.5) {
            out.bypass = true
        }
        Effect::Core(id, values)
    };
    Ok(out)
}
fn compare(id: u32, values: &[f32], state: &vst::State, side: bool) -> Res<(usize, f32)> {
    let mut core = fx::Slot::new(id, values)?;
    let mut host = vst::Host::open(state, side)?.ok_or("外掛未載入")?;
    let latency = (core.latency(), host.latency);
    let mut peak = 0f32;
    for b in 0..64 {
        let mut a = [[0.; 2]; BLOCK];
        let mut key = a;
        for (i, x) in a.iter_mut().enumerate() {
            let t = (i + b * BLOCK) as f32;
            *x = [
                0.21 * (t * 0.031).sin() + 0.05 * (t * 1.1).cos(),
                0.17 * (t * 0.058).sin(),
            ];
            key[i] = [0.31 * (t * 0.07).sin(); 2];
        }
        let mut v = a;
        core.run(&mut a, side.then_some(&key));
        host.run(&mut v, &key);
        if host.failed {
            return Err(format!("外掛處理失敗 {latency:?} b={b}").into());
        }
        for (x, y) in a.iter().flatten().zip(v.iter().flatten()) {
            if !x.is_finite() || !y.is_finite() {
                return Err("無效輸出".into());
            }
            peak = peak.max((x - y).abs());
        }
    }
    if latency.0 != latency.1 || peak > 1e-5 {
        return Err(format!("延遲 {latency:?} peak={peak:.9}").into());
    }
    Ok((latency.0, peak))
}
pub(crate) static CHECK_DIR: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();

pub fn missing(names: &str) -> String {
    let text = [
        "找不到 VST3，已改用內建效果",
        "VST3 missing. Using built-in effect",
        "VST3 が見つからないため内蔵エフェクトを使用します",
        "VST3를 찾을 수 없어 내장 효과를 사용합니다",
    ][i18n::index()];
    format!("⚠ {text} · {names}")
}

// 開檔也處理凍結前的效果。已存成 VST3 的狀態只重新連結，不覆蓋使用者設定。
pub fn upgrade(
    song: &mut Song,
    old: Option<&Song>,
    root: &Path,
    theme: &surface::Theme,
) -> Res<Option<String>> {
    let mut cache = std::collections::HashMap::new();
    let mut missing_names = std::collections::BTreeSet::new();
    let mut errors = std::collections::BTreeSet::new();
    for (i, tr) in song.tracks.iter_mut().enumerate() {
        let skip = old.and_then(|s| s.tracks.get(i)).map_or(0, |t| t.fx.len());
        let frozen = tr
            .frozen
            .iter_mut()
            .filter(|_| old.is_none())
            .flat_map(|f| f.1.iter_mut());
        for slot in tr.fx.iter_mut().skip(skip).chain(frozen) {
            let id = match &slot.effect {
                Effect::Core(id, _) if (1..=9).contains(id) => *id,
                Effect::Vst(v) if !vst::available(v) => {
                    if v.uid == PITCH_UID {
                        0
                    } else if let Some(id) = core_id(&v.uid) {
                        id
                    } else {
                        continue;
                    }
                }
                _ => continue,
            };
            let name = if id == 0 {
                PITCH
            } else {
                &theme.effects[id as usize]
            };
            if !installed(name) {
                if id == 0 {
                    errors.insert(format!("{name} VST3 未安裝"));
                    continue;
                }
                missing_names.insert(name);
                if let Effect::Vst(state) = &slot.effect {
                    match translate(id, slot, state.clone()) {
                        Ok(core) => *slot = core,
                        Err(e) => {
                            errors.insert(format!("{name} {e}"));
                        }
                    }
                }
                continue;
            }
            let result = cache
                .entry(id)
                .or_insert_with(|| vst::scan(&path(name), root).map_err(|e| e.to_string()));
            let updated = (|| -> Res<Option<Insert>> {
                let base = result.as_ref().map_err(|e| e.clone())?;
                if let Effect::Core(_, values) = &slot.effect {
                    let next = translate(id, slot, base.clone())?;
                    if let Effect::Vst(state) = &next.effect {
                        compare(id, values, state, tr.key.is_some())?;
                    }
                    return Ok(Some(next));
                }
                if !matches!(&slot.effect,Effect::Vst(v) if v.uid==base.uid) {
                    return Err("外掛識別碼不同".into());
                }
                Ok(None)
            })();
            match updated {
                Ok(Some(next)) => *slot = next,
                Ok(None) => (),
                Err(e) => {
                    errors.insert(format!("{name} {e}"));
                }
            }
        }
    }
    let mut notes = vec![];
    if !errors.is_empty() {
        let err = errors.into_iter().collect::<Vec<_>>().join("、");
        if old.is_some() {
            return Err(err.into());
        }
        notes.push(format!("⚠ 已保留原設定，VST3 載入失敗 · {err}"));
    }
    if !missing_names.is_empty() {
        notes.push(missing(
            &missing_names.into_iter().collect::<Vec<_>>().join("、"),
        ))
    }
    Ok((!notes.is_empty()).then(|| notes.join(" / ")))
}

pub fn reopen(
    pr: &mut project::Project,
    root: &Path,
    theme: &surface::Theme,
) -> Res<Option<String>> {
    let mut next = pr.song.clone();
    let hint = upgrade(&mut next, None, root, theme)?;
    if next != pr.song {
        let backup = pr.dir.join(format!(
            "before-suite-{}.cook.bak",
            media::id().trim_end_matches(".pcm")
        ));
        media::atomic(&backup, &serde_json::to_vec(&pr.song)?)?;
        pr.song = next;
    }
    Ok(hint)
}
mod check;
pub use check::check;

#[test]
fn magnet_roundtrip() -> Res<()> {
    // A separate process has no cached approved paths. Give only this child an empty suite.
    if let Some(folder)=std::env::var_os("MAGNET_MISSING_COPY"){
        let root=PathBuf::from(folder);
        assert!(!installed("Pitch Magnet"));
        let mut pr=project::Project::open(root.join("song"))?;
        let hint=reopen(&mut pr,&root,&surface::Theme::new())?.unwrap();
        assert!(hint.contains("Pitch Magnet"));
        assert!(matches!(pr.song.tracks[1].fx[0].effect,Effect::Core(9,_)));
        pr.save_now()?;
        return Ok(());
    }
    let root=Path::new(".local").join(media::id());
    let mut pr=project::Project::new(root.join("song"))?;
    let mut values:Vec<_>=fx::params(9).iter().map(|x|x.3).collect();
    values[0]=7.;values[1]=0.;values[4]=0.;values[14]=65.;
    values[17]=1.;values[18]=-7.;values[19]=-2.5;values[20]=37.;
    let mut slot=Insert::on(Effect::Core(9,values.clone()));
    slot.automation.insert(14,vec![(0,10.),(4800,120.)]);
    let state=vst::fixture("Pitch Magnet")?;
    let next=translate(9,&slot,state.clone())?;
    let mut song=pr.song.clone();
    song.tracks[1].fx.push(next.clone());
    pr.commit(song)?;
    pr.undo(false)?;
    assert!(pr.song.tracks[1].fx.is_empty());
    pr.undo(true)?;
    pr.save_now()?;
    let again=project::Project::open(pr.dir.clone())?;
    assert_eq!(again.song.tracks[1].fx[0],next);
    let Effect::Vst(v)=&next.effect else {unreachable!()};
    let fallback=translate(9,&next,v.clone())?;
    let Effect::Core(_,actual)=&fallback.effect else {unreachable!()};
    for (x,y) in actual.iter().zip(&values){assert!((x-y).abs()<1e-5)}
    let status=std::process::Command::new(std::env::current_exe()?)
        .args(["--exact","suite::magnet_roundtrip","--nocapture"])
        .env("MAGNET_MISSING_COPY",&root)
        .env("COOK_TEST_VST3",root.join("missing")).status()?;
    assert!(status.success());
    let mut recovered=project::Project::open(pr.dir.clone())?;
    assert_eq!(recovered.song.tracks[1].fx[0],fallback);
    assert!(reopen(&mut recovered,&root,&surface::Theme::new())?.is_none());
    let restored=translate(9,&fallback,state)?;
    assert_eq!(recovered.song.tracks[1].fx[0],restored);
    assert!(restored.automation.keys().eq(next.automation.keys()));
    let (latency,peak)=compare(9,&values,v,false)?;
    println!("magnet roundtrip {latency} peak {peak}");
    assert_eq!(latency,480);
    Ok(())
}
