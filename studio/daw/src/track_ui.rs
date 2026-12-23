// SPDX-License-Identifier: AGPL-3.0-only
use super::*;

impl Song {
    fn move_row(&mut self, i: usize, target: usize) -> Res<()> {
        let mut ids = self.track_rows();
        let from = ids.iter().position(|&x| x == i).ok_or("主輸出固定在下方")?;
        let to = ids
            .iter()
            .position(|&x| x == target)
            .ok_or("請移到其他軌道")?;
        ids.remove(from);
        ids.insert(to, i);
        for (rank, id) in ids.into_iter().enumerate() {
            self.tracks[id].row = Some(rank);
        }
        Ok(())
    }
    fn remove_track(&mut self, i: usize) -> Res<()> {
        if i == MAIN || i >= self.tracks.len() {
            return Err("主輸出不能刪除".into());
        }
        // 伴奏、精選人聲保留內部槽號，移除所有內容與接線。一般軌實際移除並重編接線。
        let output = self.tracks[i].output;
        if i < MAIN {
            self.tracks[i] = Song::default().tracks[i].clone();
            self.tracks[i].hidden = true;
        } else {
            self.tracks.remove(i);
        }
        let shift = |x: usize| if i > MAIN && x > i { x - 1 } else { x };
        for tr in &mut self.tracks {
            if tr.output == Some(i) {
                tr.output = output;
            }
            tr.output = tr.output.map(shift);
            tr.key = tr.key.filter(|&x| x != i).map(shift);
            tr.sends.retain(|send| send.to != i);
            for send in &mut tr.sends {
                send.to = shift(send.to)
            }
        }
        Ok(())
    }
}

impl App {
    pub(super) fn track_action(&mut self, action: Act) -> Res<()> {
        let i = self.t;
        let mut s = self.pr.song.clone();
        let recording = self.active.as_ref().is_some_and(|r| r.recording);
        if recording && !matches!(action, RenameTrack | TrackColor) {
            return Err("錄音中不能變更軌道結構，請先停錄。".into());
        }
        let mut focus = i;
        let tr = &s.tracks[i];
        let name = tr.name.clone();
        let mut message = String::new();
        if i == MAIN && !matches!(action, Add | NewVoice) {
            return Err("主輸出固定在最下方，不能移動或刪除。".into());
        }
        match action {
            Add | NewVoice => {
                let pick = if action == NewVoice {
                    Some(0)
                } else {
                    menu(
                        self.hwnd,
                        &[
                            "人聲軌　Ctrl+T",
                            "音訊軌　匯入檔案…",
                            "群組　Group",
                            "回送　Return",
                            "匯流排　Bus",
                        ],
                    )
                };
                let Some(j) = pick else { return Ok(()) };
                if j == 1 {
                    if let Some(path) = choose(self.hwnd, "*.wav;*.flac;*.mp3", false) {
                        self.import_file(path, true)?;
                    }
                    return Ok(());
                }
                let kind = [
                    Kind::Audio,
                    Kind::Audio,
                    Kind::Group,
                    Kind::Return,
                    Kind::Bus,
                ][j];
                let base = ["人聲", "音訊", "群組", "回送", "匯流排"][j];
                let n = (1..)
                    .find(|n| !s.tracks.iter().any(|t| t.name == format!("{base} {n:02}")))
                    .unwrap();
                let mut track = graph::Track::new(format!("{base} {n:02}"));
                track.kind = kind;
                if kind == Kind::Return {
                    let mut values = fx::params(8).into_iter().map(|p| p.3).collect::<Vec<_>>();
                    *values.get_mut(2).ok_or("殘響設定遺失")? = 100.;
                    track.fx.push(Insert::on(Effect::Core(8, values)));
                }
                message = format!(
                    "已新增 {}。點軌名後按 Delete 刪除，Ctrl+Z 復原。",
                    track.name
                );
                focus = s.tracks.len();
                s.tracks.push(track);
            }
            DeleteTrack => {
                let rows = s.track_rows();
                let pos = rows.iter().position(|&x| x == i).ok_or("請選取軌道")?;
                s.remove_track(i)?;
                let rows = s.track_rows();
                focus = rows.get(pos).or(rows.last()).copied().unwrap_or(MAIN);
                message = format!("已刪除「{name}」。按「復原」或 Ctrl+Z 還原。");
            }
            CopyTrack => {
                let mut copy = tr.clone();
                for slot in &mut copy.fx {
                    slot.editor_id = 0
                }
                copy.arm = false;
                copy.monitor = false;
                copy.name.push_str(" 副本");
                copy.row = None;
                focus = s.tracks.len();
                s.tracks.push(copy);
                let ids = s.track_rows();
                let pos = ids.iter().position(|&id| id == i).unwrap();
                s.move_row(focus, ids[pos + 1])?;
            }
            TrackColor => {
                let Some(j) = menu(
                    self.hwnd,
                    &["自動", "薄荷綠", "天藍", "杏橙", "淡紫", "奶黃", "珊瑚紅"],
                ) else {
                    return Ok(());
                };
                s.tracks[i].color = [
                    None,
                    Some(0x97DDCB),
                    Some(0xA8D9FA),
                    Some(0xFFAF7A),
                    Some(0xDCC6FF),
                    Some(0xFFE08A),
                    Some(0xFF9898),
                ][j];
            }
            TrackUp | TrackDown => {
                let rows = s.track_rows();
                let pos = rows.iter().position(|&id| id == i).ok_or("請先選軌")?;
                if let Some(&dest) =
                    rows.get(pos.wrapping_add_signed(if action == TrackUp { -1 } else { 1 }))
                {
                    s.move_row(i, dest)?;
                }
            }
            RenameTrack => {
                let Some(value) = ask(self.hwnd, "軌道名稱", &name) else {
                    return Ok(());
                };
                if value.trim().is_empty() {
                    return Err("軌名不能空白".into());
                }
                s.tracks[i].name = value;
            }
            _ => return Ok(()),
        }
        if action==Add && !self.hwnd.is_null(){
            if let Some(note)=suite::upgrade(&mut s,Some(&self.pr.song),&self.root,&self.theme)?{message=note}
        }
        self.commit_mix(s)?;
        if action == DeleteTrack {
            self.deleted_track = Some(i)
        }
        self.clear_selection();
        self.focus(focus);
        if !self.entered {
            self.enter_workspace()?;
        }
        self.status = message;
        Ok(())
    }
    pub(super) fn move_header(&mut self, src: usize, y: i32) {
        if src == MAIN || self.active.as_ref().is_some_and(|r| r.recording) {
            return;
        }
        self.preview = None;
        let Some(dest) = self.track_at(y) else { return };
        if dest == MAIN || dest == src {
            return;
        }
        let mut s = self.pr.song.clone();
        if s.move_row(src, dest).is_ok() {
            self.preview = Some(s);
        }
    }
}

#[cfg(test)]
#[test]
fn track_ui_delete_restore_and_reorder() -> Res<()> {
    let dir = Path::new(".local").join("軌道 刪除").join(media::id());
    let mut pr = Project::new(dir.clone())?;
    let (file, a) = codec::store(&dir, &vec![[0.15; 2]; 24000])?;
    for i in 0..3 {
        pr.insert(file.clone(), a.clone(), i > 0, 0)?;
    }
    drop(a);
    let mut s = pr.song.clone();
    s.tracks.push(graph::Track {
        kind: Kind::Group,
        ..graph::Track::new("合唱".into())
    });
    s.tracks.push(graph::Track {
        kind: Kind::Return,
        ..graph::Track::new("殘響".into())
    });
    s.tracks[3].fx.push(Insert::on(Effect::Gain(-6.)));
    s.tracks[3].output = Some(5);
    s.tracks[4].output = Some(5);
    s.tracks[3].color = Some(0x91DAA9);
    s.tracks[0].key = Some(3);
    s.tracks[4].sends.push(SendTo {
        to: 6,
        db: -14.,
        pre: false,
    });
    pr.commit(s.clone())?;
    let dry = codec::mix(&pr.song, &pr.pool, MAIN)?;
    let mut app = App::new(std::ptr::null_mut(), dir.clone(), pr);
    let mut canvas = unsafe { Surface::new(1280, 800, 1.)? };
    app.draw(&mut canvas);
    assert_eq!(app.hit(77, 800 - FOOT - ROW - 16), Some(Add));
    let y = TOP + 2 * ROW + 14;
    app.down(45, y, false)?;
    app.up(45, y)?;
    app.act(Remove)?;
    assert!(app.status.contains("已刪除"));
    assert!(dir.join(&file).exists());
    assert_eq!(app.pr.song.tracks[0].key, None);
    assert_eq!(app.pr.song.tracks[3].output, Some(4));
    assert_eq!(app.pr.song.tracks[3].sends[0].to, 5);
    app.draw(&mut canvas);
    let undo = (LEFT + 285, 800 - FOOT - ROW - 16);
    assert_eq!(app.hit(undo.0, undo.1), Some(Undo));
    app.down(undo.0, undo.1, false)?;
    app.up(undo.0, undo.1)?;
    assert_eq!(app.t, 3);
    assert_eq!(app.pr.song, s);
    assert_eq!(media::load(&dir)?.0, s);
    assert_eq!(codec::mix(&app.pr.song, &app.pr.pool, MAIN)?, dry);
    app.act(Name(5))?;
    app.act(DeleteTrack)?;
    assert_eq!(app.pr.song.tracks[3].output, Some(MAIN));
    assert_eq!(app.pr.song.tracks[4].sends[0].to, 5);
    app.act(Undo)?;
    assert_eq!(app.pr.song, s);
    app.act(Name(0))?;
    app.act(Remove)?;
    assert!(!app.pr.song.track_rows().contains(&0));
    app.act(Undo)?;
    assert_eq!(app.pr.song, s);
    app.act(Name(MAIN))?;
    assert!(app.act(Remove).is_err());
    app.focus(0);
    app.draw(&mut canvas);
    app.down(45, y, false)?;
    app.motion(45, TOP + 12);
    app.up(45, TOP + 12)?;
    assert_eq!(app.pr.song.track_rows()[0], 3);
    assert_eq!(app.pr.song.tracks[0].key, Some(3));
    app.act(TrackDown)?;
    assert_eq!(app.pr.song.track_rows()[1], 3);
    app.act(TrackUp)?;
    // 先移到伴奏上方，再剪下兩列。貼上起點依畫面順序，不能取內部最小編號。
    app.edit.select(3, 0, false);
    app.edit.select(0, 0, true);
    app.act(CopyClips)?;
    assert_eq!(app.t, 3);
    app.act(CutClips)?;
    assert_eq!(app.t, 3);
    app.at = 0;
    app.act(PasteClips)?;
    assert_eq!(app.pr.song.tracks[3].clips, s.tracks[3].clips);
    assert_eq!(app.pr.song.tracks[0].clips, s.tracks[0].clips);
    app.act(Name(3))?;
    app.act(CopyTrack)?;
    assert_eq!(app.pr.song.track_rows()[1], app.t);
    assert_eq!(app.pr.song.tracks[app.t].clips, s.tracks[3].clips);
    app.draw(&mut canvas);
    let n = app.pr.song.tracks.len();
    app.down(LEFT + 15, TOP + 44, false)?;
    app.up(LEFT + 15, TOP + 44)?;
    app.act(Remove)?;
    assert_eq!(app.pr.song.tracks.len(), n);
    assert!(app.pr.song.tracks[3].clips.is_empty());
    app.act(Undo)?;
    app.act(NewVoice)?;
    assert_eq!(app.pr.song.tracks.len(), n + 1);
    assert_eq!(app.pr.song.track_rows().last(), Some(&app.t));
    let wav = dir.join("空白 匯入.wav");
    codec::export(&s, &app.pr.pool, &wav, MAIN, false)?;
    app.import_file(wav, true)?;
    offline::finish(&mut app)?;
    assert_eq!(app.pr.song.tracks.len(), n + 2);
    assert_eq!(app.pr.song.tracks[app.t].clips.len(), 1);
    assert_eq!(media::load(&dir)?.0, app.pr.song);
    drop(app);
    std::fs::remove_dir_all(dir)?;
    Ok(())
}
