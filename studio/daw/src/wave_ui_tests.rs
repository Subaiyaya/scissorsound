use super::*;
fn app() -> App {
    let dir = Path::new(".local/wave1/tests").join(media::id());
    let mut a = App::new(
        std::ptr::null_mut(),
        dir.clone(),
        Project::new(dir).unwrap(),
    );
    a.enter_workspace().unwrap();
    a.focus(0);
    a.pr.song.tracks[0].db = -4.25;
    a.hits = vec![
        (Box2(10, 100, 185, 15), Fader(0)),
        (Box2(10, 80, 80, 20), Vol(0)),
        (Box2(90, 80, 40, 20), Pan(0)),
    ];
    a
}
#[test]
fn fader_grab_no_jump() {
    let mut a = app();
    let x = 12 + fader_pos(-4.25);
    a.down(x, 104, false).unwrap();
    a.up(x, 104).unwrap();
    assert_eq!(a.pr.song.tracks[0].db, -4.25);
}
#[test]
fn fader_click_is_immediate() {
    let mut a = app();
    a.down(102, 104, false).unwrap();
    assert_eq!(a.preview.unwrap().tracks[0].db, -12.);
}
#[test]
fn pan_drag_and_reset() {
    let mut a = app();
    a.down(101, 90, false).unwrap();
    a.motion(171, 90);
    a.up(171, 90).unwrap();
    assert_eq!(a.pr.song.tracks[0].pan, 1.);
    a.reset_mix_value(Pan(0)).unwrap();
    assert_eq!(a.pr.song.tracks[0].pan, 0.);
}
#[test]
fn shift_fine_ratio() {
    let run = |fine| {
        let mut a = app();
        a.down(40, 90, fine).unwrap();
        a.motion(40, 190);
        let before = a.preview.as_ref().unwrap().tracks[0].db;
        a.fine = !fine;
        a.motion(40, 190);
        a.up(40, 190).unwrap();
        assert!((a.pr.song.tracks[0].db - before).abs() <= 0.1);
        before + 4.25
    };
    assert!((run(true) / run(false) - 0.1).abs() <= 0.001)
}
#[test]
fn wheel_coalesces_undo() {
    let mut a = app();
    for _ in 0..10 {
        a.mix_wheel(Vol(0), 1, false).unwrap();
    }
    assert_eq!(a.pr.song.tracks[0].db, 0.75);
    a.pr.undo(false).unwrap();
    assert_eq!(a.pr.song.tracks[0].db, -4.25);
    a.pr.undo(true).unwrap();
    assert_eq!(a.pr.song.tracks[0].db, 0.75)
}
#[test]
fn meter_catches_single_block_peak() {
    let p = std::sync::atomic::AtomicUsize::new(0);
    for v in [0.2, 1., 0.1] {
        transport::publish_peak(&p, v)
    }
    assert_eq!(f32::from_bits(p.swap(0, Ordering::Relaxed) as u32), 1.);
    let mut m = Ballistic::default();
    m.update(1., 0.);
    m.update(0., 1.);
    assert_eq!(m.hold, 1.);
    assert!((20. * m.db.log10() + 24.).abs() < 0.01)
}
fn chain() -> App {
    let mut a = app();
    a.width = 1280;
    let mut slot = Insert::on(Effect::Core(0, vec![-3.]));
    slot.editor_id = 99;
    slot.bypass = true;
    slot.automation.insert(0, vec![(0, -2.)]);
    a.pr.song.tracks[0].fx.push(slot);
    a
}
#[test]
fn slot_menu_single_effect() {
    assert_eq!(chain().slot_labels(0).len(), 7)
}
#[test]
fn slot_duplicate_keeps_state() {
    let mut a = chain();
    a.duplicate_slot(0).unwrap();
    let mut s = a.pr.song.tracks[0].fx[0].clone();
    s.editor_id = 0;
    assert_eq!(a.pr.song.tracks[0].fx[1], s)
}
#[test]
fn remove_keeps_page() {
    let mut a = chain();
    for _ in 0..6 {
        a.duplicate_slot(0).unwrap()
    }
    a.page = 1;
    a.remove_slot(0, 5).unwrap();
    assert_eq!(a.page, 1)
}
#[test]
fn wheel_pages_chain() {
    let mut a = chain();
    for _ in 0..6 {
        a.duplicate_slot(0).unwrap()
    }
    a.page = 0;
    a.page_chain(-1);
    assert_eq!(a.page, 1);
    a.page_chain(1);
    assert_eq!(a.page, 0)
}
#[test]
fn wheel_delta_accumulates() {
    let mut a = app();
    a.width = 1280;
    let anchor = a.raw_pos(500);
    let old = a.spp;
    for _ in 0..4 {
        let n = a.wheel_steps(30);
        if n != 0 {
            a.zoom_at(500, n)
        }
    }
    assert_eq!(a.spp, old * 0.8);
    assert!(a.x(anchor).abs_diff(500) <= 1)
}
#[test]
fn edge_autoscroll() {
    let mut a = app();
    a.width = 1280;
    a.drag = Some(Drag::Box);
    a.motion(1270, 240);
    for _ in 0..16 {
        a.edge_scroll();
    }
    assert!(a.left > 0);
    a.motion(700, 240);
    let old = a.left;
    a.edge_scroll();
    assert_eq!(old, a.left)
}
fn drop_audio(a: &mut App, multi: bool) -> Res<()> {
    let file = a.root.join("wave.wav");
    let mut writer = hound::WavWriter::create(
        &file,
        hound::WavSpec {
            channels: 1,
            sample_rate: 48000,
            bits_per_sample: 16,
            sample_format: hound::SampleFormat::Int,
        },
    )?;
    for _ in 0..4800 {
        writer.write_sample(1234i16)?
    }
    writer.finalize()?;
    let files = if multi {
        vec![file.clone(), a.root.join("bad.wav"), file]
    } else {
        vec![file]
    };
    a.width = 1280;
    a.height = 800;
    a.spp = 120.;
    a.left = 12000;
    a.drop_files(files, LEFT + 100, TOP + 10)?;
    let now = std::time::Instant::now();
    while a.busy.is_some() {
        a.tick()?;
        assert!(now.elapsed().as_secs() < 5);
        thread::sleep(std::time::Duration::from_millis(5))
    }
    Ok(())
}
#[test]
fn drop_at_pointer() -> Res<()> {
    let mut a = app();
    drop_audio(&mut a, false)?;
    assert_eq!(a.pr.song.tracks[0].clips[0].at, 24000);
    Ok(())
}
#[test]
fn drop_multiple_files_one_undo() -> Res<()> {
    let mut a = app();
    let old = a.pr.song.clone();
    drop_audio(&mut a, true)?;
    assert_eq!(a.pr.song.tracks.len(), old.tracks.len() + 2);
    assert!(a.status.contains("bad.wav"));
    for t in &a.pr.song.tracks[old.tracks.len()..] {
        assert_eq!(t.clips[0].at, 24000)
    }
    a.pr.undo(false)?;
    assert_eq!(a.pr.song, old);
    Ok(())
}
#[test]
fn import_keeps_view() -> Res<()> {
    let mut a = app();
    drop_audio(&mut a, false)?;
    drop_audio(&mut a, true)?;
    assert_eq!((a.left, a.spp), (12000, 120.));
    Ok(())
}
#[test]
fn wave_translations() {
    let tables = [include_str!("../lang/zh-TW.json"),include_str!("../lang/en.json"),include_str!("../lang/ja.json"),include_str!("../lang/ko.json")].map(|s|serde_json::from_str::<Vec<String>>(s).unwrap());
    for row in 584..tables[0].len(){
        for table in &tables[1..] {
            assert_eq!(table.len(),tables[0].len());
            assert!(!table[row].trim().is_empty());
            assert_ne!(table[row],tables[0][row]);
        }
    }
    assert!(tables[0].len()>=593);
}
