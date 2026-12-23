use super::*;

fn should_store(authoritative:bool,old:&Effect,state:&vst::State)->bool{
    let Effect::Vst(v)=old else{return false};
    if suite::core_id(&v.uid).is_some(){return !authoritative && v.params!=state.params}
    // 未有新手勢時只接受同步後參數相符的第三方狀態，避免舊旋鈕值倒灌。
    !authoritative || (v.params==state.params && v.blob!=state.blob)
}
#[test]
fn third_party_after_undo()->Res<()>{
    let root=Path::new(".local/review").join(media::id());
    let mut p=Project::new(root.clone())?;
    let state=vst::State{name:"Sampler".into(),uid:"mock".into(),params:vec![(1,"Level".into(),0.2)],blob:b"old file".to_vec(),aux:false,pitch_file:None};
    p.song.tracks[0].fx.push(Insert::on(Effect::Vst(state.clone())));
    let mut edited=p.song.clone();
    if let Effect::Vst(s)=&mut edited.tracks[0].fx[0].effect{s.params[0].2=0.8;}
    p.commit(edited)?;
    p.undo(false)?;
    let mut app=App::new(std::ptr::null_mut(),root.clone(),p);
    let mut closed=state.clone();
    closed.params[0].2=0.8;
    assert!(!should_store(true,&app.pr.song.tracks[0].fx[0].effect,&closed));
    closed.params=state.params.clone();
    closed.blob=b"new file".to_vec();
    if should_store(true,&app.pr.song.tracks[0].fx[0].effect,&closed){app.save_editor_state(0,0,closed.clone())?;}
    assert_eq!(Project::open(root)?.song.tracks[0].fx[0].effect,Effect::Vst(closed));
    Ok(())
}
impl App {
    pub(crate) fn flush_editor(&mut self)->Res<bool>{
        let Some(e)=&mut self.editor else{return Ok(false)};
        let Some((preview,values))=e.changes() else{return Ok(false)};
        if preview && self.active.is_none(){return Ok(false)}
        let mut song=self.pr.song.clone();
        let Some(slot)=song.tracks.iter_mut().flat_map(|t|&mut t.fx).find(|s|s.editor_id==e.id) else{return Ok(false)};
        if let Effect::Vst(v)=&mut slot.effect{
            for (id,_,value) in &mut v.params {
                if let Some((_,x))=values.iter().find(|(k,_)|k==id){*value=*x}
            }
        }
        if preview{
            if let Some(run)=&self.active{run.preview(&song,&self.pr.pool)}
            return Ok(false)
        }
        self.commit_mix(song)?;
        Ok(true)
    }
    pub(super) fn remove_slot(&mut self,t:usize,i:usize)->Res<()>{
        let mut song=self.pr.song.clone();
        let slot=&song.tracks[t].fx[i];
        if let Some(e)=self.editor.as_mut().filter(|e|e.id==slot.editor_id){
            e.close()?;
            self.remove_editor=true;
            self.next_editor=None;
            return Ok(())
        }
        let name=match &slot.effect{
            Effect::Vst(v)=>effect_name(&v.name),
            Effect::Core(id,_)=>effect_name(&self.theme.effects[*id as usize]),
            _=>"效果",
        }.to_owned();
        song.tracks[t].fx.remove(i);
        self.commit_mix(song)?;
        self.page=self.page.min(self.pr.song.tracks[t].fx.len().saturating_sub(1)/slot_ui::capacity(self.width));
        self.status=format!("已移除 {name}，Ctrl+Z 復原");
        Ok(())
    }
    pub(super) fn editor_tick(&mut self) -> Res<bool> {
        let Some(e) = &mut self.editor else {
            return Ok(false);
        };
        let id = e.id;
        let mut slots = self.pr.song.tracks.iter().enumerate().flat_map(|(t, tr)| {
            tr.fx
                .iter()
                .enumerate()
                .filter(move |(_, s)| s.editor_id == id)
                .map(move |(i, _)| (t, i))
        });
        let target = slots.next().filter(|_| slots.next().is_none());
        drop(slots);
        if target.is_none() {
            e.close()?;
        }
        match e.poll(self.active.is_some(),&self.pr.dir) {
            Ok(None) => {
                if e.saving_pitch(){
                    self.status=if self.active.is_some(){"停止播放後將儲存 Pitch 修音。"}else{"正在背景儲存 Pitch 修音…"} .into();
                    return Ok(true);
                }
                self.flush_editor()
            }
            r => {
                let save=self.pitch_save.take();
                let authoritative=e.authoritative();
                let next=self.next_editor.take();
                let remove=std::mem::take(&mut self.remove_editor);
                self.editor = None;
                self.update_mix();
                if let Err(err) = &r {
                    if err.to_string().contains("沒有原生介面") {
                        if let Some((t, i)) =
                            target.filter(|(t, _)| *t == self.t && self.panel.is_none())
                        {
                            if matches!(&self.pr.song.tracks[t].fx[i].effect,Effect::Vst(v) if suite::core_id(&v.uid).is_some()){
                                return Err(format!("無法開啟原生介面 · {err}").into())
                            }
                            self.knob_page = 0;
                            self.panel = Some(Fx(i));
                            self.status =
                                format!("「{}」使用參數面板。", self.pr.song.tracks[t].name);
                            return Ok(true);
                        }
                    }
                }
                let state = r?.unwrap();
                let (t, i) = target.ok_or("原插槽已變更，未套用外掛設定。")?;
                if should_store(authoritative,&self.pr.song.tracks[t].fx[i].effect,&state) {
                    self.save_editor_state(t, i, state)?;
                }
                if remove {return self.remove_slot(t,i).map(|_|true)}
                if let Some((track,index))=next{
                    self.focus(track);
                    return self.show_effect(index).map(|_|true)
                }
                self.status = "已儲存外掛設定。".into();
                if let Some(copy)=save{self.save_project(copy)?;}
                Ok(true)
            }
        }
    }
    pub(super) fn show_effect(&mut self, i: usize) -> Res<()> {
        let Some(slot) = self.pr.song.tracks[self.t].fx.get(i) else {
            return Ok(());
        };
        if let Effect::Core(id,_) = &slot.effect {
            if (1..=9).contains(id) && !self.hwnd.is_null(){
                let name=&self.theme.effects[*id as usize];
                if suite::installed(name){return Err(format!("{name} 無法安全轉換，已保留原設定，請檢查 VST3 版本").into())}
                self.status=suite::missing(name);
            }
        }
        if let Effect::Vst(v) = &slot.effect {
            if !vst::available(v) {
                return self.act(FxMenu(i));
            }
            if let Some(e) = &mut self.editor {
                e.close()?;
                self.next_editor=(e.id!=slot.editor_id).then_some((self.t,i));
                return Ok(());
            }
            media::save(&self.pr.dir, &self.pr.song)?;
            static SERIAL: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
            let id = SERIAL.fetch_add(1, Ordering::Relaxed);
            let e = vst::Editor::open(v, &self.root, self.hwnd as usize, id)?;
            self.pr.song.tracks[self.t].fx[i].editor_id = id;
            self.editor = Some(e);
            self.update_mix();
            self.status = "再點名稱或關閉視窗即可儲存，點 ⋯ 可使用參數清單。".into();
        } else {
            self.knob_page = 0;
            self.panel = Some(Fx(i));
        }
        Ok(())
    }
    fn params(slot: &Insert) -> Vec<(String, f32, f32, f32, f32, String)> {
        match &slot.effect {
            Effect::Core(id, v) => fx::params(*id)
                .into_iter()
                .zip(fx::steps(*id))
                .enumerate()
                .map(|(j, ((name, min, max, def), (step, unit)))| {
                    (name, min, max, v.get(j).copied().unwrap_or(def), step, unit)
                })
                .collect(),
            Effect::Vst(v) => v
                .params
                .iter()
                .map(|(_, name, x)| (name.clone(), 0., 1., *x as f32, 0., String::new()))
                .collect(),
            Effect::Duck(v) => vec![("閃避量".into(), 0., 1., *v, 0.01, String::new())],
            _ => vec![],
        }
    }
    fn key_id(slot: &Insert, j: usize) -> u32 {
        if let Effect::Vst(v) = &slot.effect {
            v.params.get(j).map_or(j as u32, |p| p.0)
        } else {
            j as u32
        }
    }
    pub(super) fn knob_value(
        &self,
        i: usize,
        j: usize,
    ) -> Option<(String, f32, f32, f32, f32, String)> {
        let slot = self.pr.song.tracks.get(self.t)?.fx.get(i)?;
        let mut p = Self::params(slot).get(j)?.clone();
        if let Some(points) = slot
            .automation
            .get(&Self::key_id(slot, j))
            .filter(|v| !v.is_empty())
        {
            p.3 = value(points, self.mix_position(), p.3)
        }
        Some(p)
    }
    pub(super) fn knob_set(&mut self, i: usize, j: usize, v: f32) {
        let Some((_, lo, hi, _, step, _)) = self.knob_value(i, j) else {
            return;
        };
        let v = if step > 0. {
            lo + ((v - lo) / step).round() * step
        } else {
            v
        }
        .clamp(lo, hi);
        let mut song = self.pr.song.clone();
        let slot = &mut song.tracks[self.t].fx[i];
        let key = Self::key_id(slot, j);
        if let Some(points) = slot.automation.get_mut(&key) {
            Self::write_point(points, self.mix_position(), v)
        } else {
            match &mut slot.effect {
                Effect::Core(id, params) => {
                    let p = fx::params(*id);
                    while params.len() < p.len() {
                        params.push(p[params.len()].3)
                    }
                    params[j] = v
                }
                Effect::Vst(state) => state.params[j].2 = v as f64,
                Effect::Duck(a) => *a = v,
                _ => return,
            }
        }
        self.preview = Some(song);
        self.preview_mix()
    }
    pub(super) fn effect_page(&mut self, s: &mut Surface, i: usize, x: i32, y: i32) {
        let song = self.preview.as_ref().unwrap_or(&self.pr.song);
        let Some(slot) = song.tracks.get(self.t).and_then(|t| t.fx.get(i)) else {
            self.panel = None;
            return;
        };
        let th = &self.theme;
        let name = match slot.effect {
            Effect::Vst(ref v) => effect_name(&v.name),
            Effect::Core(id, _) => th.effects.get(id as usize).map_or("效果", |s|effect_name(s)),
            _ => "側鏈閃避",
        };
        let params = Self::params(slot);
        let pages = params.len().div_ceil(10).max(1);
        let ink = th.ink;
        s.fill(Box2(x, y, 660, 65), ink);
        s.fill(Box2(x+13,y+5,62,55),th.yellow);
        s.hero(x+14,y+2,60);
        s.fill(Box2(x+82,y+10,333,44),th.red);
        s.fill(Box2(x+78,y+6,333,44),th.yellow);
        s.label(Box2(x+90,y+6,310,44),name,-25,ink,false);
        s.fill(Box2(x+1,y+65,658,318),th.mint);
        key(
            s,
            &mut self.hits,
            Box2(x + 432, y + 14, 92, 34),
            Bypass(i),
            if slot.bypass {
                "已旁通"
            } else {
                "啟用中"
            },
            if slot.bypass { th.paper } else { th.mint },
            ink,
            15,
        );
        key(
            s,
            &mut self.hits,
            Box2(x + 535, y + 14, 100, 34),
            ClosePanel,
            "關閉 Esc",
            th.paper,
            ink,
            15,
        );
        s.label(
            Box2(x + 24, y + 68, 610, 32),
            "上下拖曳旋鈕即時調整　／　點一下輸入數值　／　亮色旋鈕有自動化",
            -15,
            ink,
            false,
        );
        if params.is_empty() {
            s.label(
                Box2(x + 20, y + 120, 620, 60),
                "外掛沒有可調整的參數。",
                -18,
                ink,
                true,
            )
        }
        for (j, (name, lo, hi, v, _, unit)) in
            params.iter().enumerate().skip(10 * self.knob_page).take(10)
        {
            let ox = x + 20 + (j % 5) as i32 * 125;
            let oy = y + 105 + (j % 10 / 5) as i32 * 137;
            let area = Box2(ox, oy, 119, 128);
            let auto = slot.automation.get(&Self::key_id(slot, j));
            let v = auto
                .filter(|a| !a.is_empty())
                .map_or(*v, |a| value(a, self.mix_position(), *v));
            let u = ((v - lo) / (hi - lo).max(1e-9)).clamp(0., 1.);
            s.fill(Box2(ox + 2, oy + 3, 119, 128), ink);
            s.fill(area, if auto.is_some() { th.yellow } else { th.paper });
            self.hits.push((area, Knob(i, j)));
            s.label(Box2(ox + 3, oy + 4, 113, 25), name, -14, ink, true);
            let (cx, cy) = (ox + 59, oy + 64);
            for dy in -30i32..=30 {
                let dx = ((900 - dy * dy) as f32).sqrt() as i32;
                s.fill(Box2(cx - dx, cy + dy, 2 * dx + 1, 1), ink)
            }
            let angle = (u * 1.5 - 1.25) * std::f32::consts::PI;
            for r in 8..27 {
                let (dx, dy) = (
                    (angle.cos() * r as f32) as i32,
                    (angle.sin() * r as f32) as i32,
                );
                s.fill(Box2(cx + dx - 2, cy + dy - 2, 5, 5), ORANGE)
            }
            s.label(
                Box2(ox + 2, oy + 97, 115, 26),
                &format!("{v:.2} {unit}"),
                -14,
                ink,
                true,
            );
        }
        if pages > 1 {
            key(
                s,
                &mut self.hits,
                Box2(x + 461, y + 387, 174, 34),
                KnobNext(pages),
                &format!("下一頁　{} / {pages}", self.knob_page + 1),
                th.mint,
                ink,
                14,
            )
        }
        s.label(
            Box2(x + 22, y + 386, 432, 36),
            &song.tracks[self.t].name,
            -16,
            ink,
            false,
        )
    }
}

#[test]
fn eight_panels() -> Res<()> {
    let root = Path::new(".local").join(media::id());
    let mut pr = Project::new(root.join("song"))?;
    for id in 1..=9 {
        pr.song.tracks[1].fx.push(Insert::on(Effect::Core(
            id,
            fx::params(id).iter().map(|p| p.3).collect(),
        )))
    }
    let mut app = App::new(std::ptr::null_mut(), root, pr);
    app.enter_workspace()?;
    let mut s = unsafe { Surface::new(1280, 770, 1.)? };
    for i in 0..9 {
        app.page = i / 4;
        app.draw(&mut s);
        offline::press(&mut app, Fx(i))?;
        app.draw(&mut s);
        assert_eq!(app.panel, Some(Fx(i)));
        let (b, _) = app.hits.iter().find(|(_, a)| *a == Knob(i, 0)).unwrap();
        let (x, y) = (b.0 + 60, b.1 + 64);
        let (_, lo, hi, v, _, _) = app.knob_value(i, 0).unwrap();
        app.down(x, y, false)?;
        let dy = if v > (lo + hi) * 0.5 { 145 } else { -145 };
        app.motion(x, y + dy);
        app.up(x, y + dy)?;
        assert_ne!(app.knob_value(i, 0).unwrap().3, v);
        app.draw(&mut s);
        s.snapshot(&app.root.join(format!("panel-{i}.bmp")))?;
        offline::press(&mut app, Bypass(i))?;
        assert!(app.pr.song.tracks[1].fx[i].bypass);
        offline::press(&mut app, ClosePanel)?;
    }
    Ok(())
}

// Run only on the isolated desktop with the release editor child and a menu driver.
#[test]
fn magnet_window() -> Res<()> {
    let Some(folder)=std::env::var_os("MAGNET_WINDOW") else {return Ok(())};
    use windows_sys::Win32::UI::WindowsAndMessaging::*;
    use std::{ptr::null_mut,thread,time::Duration};
    let root=PathBuf::from(folder);
    std::fs::create_dir_all(&root)?;
    let hwnd=unsafe{CreateWindowExW(0,windows_sys::w!("STATIC"),windows_sys::w!("Magnet QA"),
        WS_OVERLAPPEDWINDOW|WS_VISIBLE,40,40,850,650,null_mut(),null_mut(),null_mut(),std::ptr::null())};
    assert!(!hwnd.is_null());
    for (lang,code) in i18n::CODES.iter().enumerate(){
        let mut pr=Project::new(root.join(media::id()))?;
        let samples:Vec<_>=(0..RATE*3).map(|i|[0.18*(std::f32::consts::TAU*224.491*i as f32/48000.).sin();2]).collect();
        let (f,a)=codec::store(&pr.dir,&samples)?;
        pr.insert(f,a,false,0)?;
        let mut app=App::new(hwnd,root.clone(),pr);
        app.enter_workspace()?;
        app.focus(0);
        i18n::set(lang);
        assert_eq!(app.t,0);
        std::fs::write(root.join("phase"),format!("{code}-menu"))?;
        app.act(AddFx)?;
        assert!(matches!(&app.pr.song.tracks[0].fx[0].effect,Effect::Vst(v) if suite::core_id(&v.uid)==Some(9)));
        assert!(app.editor.is_some());
        thread::sleep(Duration::from_millis(1200));
        if lang==0{
            let mut open=Graph::new(&app.pr.song,&app.pr.pool)?;
            open.bind_editors()?;
            open.attach_editors(true);
            let mut closed=Graph::new(&app.pr.song,&app.pr.pool)?;
            let mut pos=open.prime(0);
            assert_eq!(pos,closed.prime(0));
            std::fs::write(root.join("phase"),"before")?;
            thread::sleep(Duration::from_millis(600));
            let mut peak=0f32;
            for i in 0..200{
                let mut a=[[0.;2];480];let mut b=a;
                open.render(pos,&mut a);closed.render(pos,&mut b);
                assert_eq!(a,b);
                peak=peak.max(a.iter().flatten().map(|v|v.abs()).fold(0.,f32::max));
                pos+=480;
                if i==80{std::fs::write(root.join("phase"),"playing")?;}
                thread::sleep(Duration::from_millis(10));
            }
            assert!(peak>0.05&&!open.plugin_error&&!closed.plugin_error);
            println!("tap peak {peak} main difference 0");
            thread::sleep(Duration::from_millis(650));
            std::fs::write(root.join("phase"),"stopped")?;
            thread::sleep(Duration::from_millis(600));
        }
        let mut editor=app.editor.take().unwrap();
        editor.close()?;
        let mut done=false;
        for _ in 0..200{
            if editor.poll(false,&app.pr.dir)?.is_some(){done=true;break}
            thread::sleep(Duration::from_millis(20));
        }
        assert!(done);
        app.panel=Some(Fx(0));
        let mut canvas=unsafe{Surface::new(1280,800,1.)?};
        for page in 0..3{
            app.knob_page=page;
            app.draw(&mut canvas);
            canvas.snapshot(&root.join(format!("{code}-{page}.bmp")))?;
        }
    }
    unsafe{DestroyWindow(hwnd);}
    i18n::set(0);
    Ok(())
}
