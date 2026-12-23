use super::*;
use std::{fs, sync::Arc};
pub struct Project {
    pub song: Song,
    pub dir: PathBuf,
    pub pool: Pool,
    saved: Song,
    pub unnamed: bool,
    past: Vec<Song>,revision:usize,
    future: Vec<Song>,
}
impl Project {
    pub fn open(dir: PathBuf) -> Res<Self> {
        let (mut song, pool) = media::load(&dir)?;
        // 重新開啟專案後，輸入監聽需由本次操作重新啟用。
        for t in &mut song.tracks {
            t.monitor = false
        }
        let mut saved:Song=fs::read(dir.join("saved.cook")).ok()
            .and_then(|b|serde_json::from_slice(&b).ok()).unwrap_or_else(||song.clone());
        vst::bind_files(&mut saved,&dir)?;
        for t in &mut saved.tracks { t.monitor=false }
        Ok(Self {
            saved,
            unnamed: dir.join(".draft").exists(),
            song,
            dir,
            pool,
            past: vec![],revision:0,
            future: vec![],
        })
    }
    pub fn new(dir: PathBuf) -> Res<Self> {
        fs::create_dir_all(&dir)?;
        if dir.join("song.cook").exists() {
            return Err("已有專案".into());
        }
        media::save(&dir, &Song::default())?;
        fs::write(dir.join(".draft"), [])?;
        let mut project=Self::open(dir)?;
        project.checkpoint()?;
        Ok(project)
    }
    pub fn dirty(&self)->bool {self.song!=self.saved}
    fn checkpoint(&mut self)->Res<()> {
        media::atomic(&self.dir.join("saved.cook"),&serde_json::to_vec(&self.song)?)?;
        self.saved=self.song.clone();
        Ok(())
    }
    pub fn save_as(&mut self,dir:PathBuf)->Res<()> {
        // 先複製所有媒體，含復原及剪貼簿仍會引用的片段。只接受全新資料夾。
        if dir.exists(){return Err("請選擇新的專案資料夾名稱".into())}
        fs::create_dir(&dir)?;
        for name in self.pool.keys(){
            if name.strip_suffix(".pcm").is_none_or(|s|s.parse::<u128>().is_err()){return Err("音訊路徑不符".into())}
            let mut dst=fs::File::create_new(dir.join(name))?;
            std::io::copy(&mut fs::File::open(self.dir.join(name))?,&mut dst)?;
            dst.sync_all()?;
        }
        media::save(&dir,&self.song)?;
        Graph::check(&media::load(&dir)?.0,&self.pool)?;
        media::atomic(&dir.join("saved.cook"),&serde_json::to_vec(&self.song)?)?;
        // 另存副本後，原本已命名的工程回到使用者最後手動儲存的版本。
        if !self.unnamed && self.dirty(){media::save(&self.dir,&self.saved)?}
        vst::bind_files(&mut self.song,&dir)?;
        self.dir=dir;
        self.saved=self.song.clone();
        self.unnamed=false;
        Ok(())
    }
    pub fn save_now(&mut self)->Res<()> {
        media::save(&self.dir,&self.song)?;
        self.checkpoint()
    }
    pub fn discard(&mut self)->Res<()> {
        media::save(&self.dir,&self.saved)?;
        self.song=self.saved.clone();
        Ok(())
    }
    pub fn revision(&self)->usize{self.revision}
    pub fn can_merge(&self,id:usize)->bool{self.revision==id&&!self.past.is_empty()&&self.future.is_empty()}
    pub fn merge_latest(&mut self,song:Song)->Res<()>{
        Graph::check(&song,&self.pool)?;
        media::save(&self.dir,&song)?;
        self.song=song;
        Ok(())
    }
    pub fn commit(&mut self, song: Song) -> Res<()> {
        self.commit_notifying(song, |_,_| {})
    }
    pub fn commit_notifying(&mut self, song: Song, notify: impl FnOnce(&Song,&Pool)) -> Res<()> {
        if self.song == song {
            notify(&song, &self.pool);
            self.revision+=1;
            return Ok(());
        }
        #[cfg(test)] let stamp=std::time::Instant::now();
        Graph::check(&song, &self.pool)?;
        #[cfg(test)] crate::perf::log("check",stamp);
        notify(&song, &self.pool);
        if !self.dir.join("saved.cook").exists(){ self.checkpoint()?; }
        media::save(&self.dir, &song)?;
        self.revision+=1;
        self.past.push(std::mem::replace(&mut self.song, song));
        if self.past.len() > 100 {
            self.past.remove(0);
        }
        self.future.clear();
        Ok(())
    }
    pub fn undo(&mut self, redo: bool) -> Res<()> {
        self.revision+=1;
        let (a, b) = if redo {
            (&mut self.future, &mut self.past)
        } else {
            (&mut self.past, &mut self.future)
        };
        if let Some(s) = a.last() {
            media::save(&self.dir, s)?;
            b.push(std::mem::replace(&mut self.song, a.pop().unwrap()))
        }
        Ok(())
    }
    pub fn insert(&mut self, file: String, a: Arc<Audio>, voice: bool, at: usize) -> Res<usize> {
        let mut s = self.song.clone();
        let n = a.samples.len();
        self.pool.insert(file.clone(), a);
        let t = s.add(file, n, voice, at);
        if s.tracks[t].clips.is_empty() {
            return Err("錄音短於補償時間，音檔已保留".into());
        }
        self.commit(s)?;
        Ok(t)
    }
    pub fn freeze(&mut self, t: usize) -> Res<()> {
        let mut s = self.song.clone();
        if s.tracks[t].kind != Kind::Audio || s.tracks[t].clips.is_empty() {
            return Err("請選擇有內容的音軌".into());
        }
        let track = &mut s.tracks[t];
        if let Some((clips, fx)) = track.frozen.take() {
            track.clips = clips;
            track.fx = fx;
            self.commit(s)?;
            return Ok(());
        }
        let mut temp = s.clone();
        for a in &mut temp.tracks {
            a.solo = false
        }
        let a = &mut temp.tracks[t];
        a.db = 0.;
        a.pan = 0.;
        a.mute = false;
        a.invert = false;
        a.curve.clear();
        let data = codec::mix(&temp, &self.pool, t)?;
        let (file, a) = codec::store(&self.dir, &data)?;
        self.pool.insert(file.clone(), a);
        let tr = &mut s.tracks[t];
        tr.frozen = Some((std::mem::take(&mut tr.clips), std::mem::take(&mut tr.fx)));
        tr.clips.push(Clip {
            file,
            at: 0,
            src: 0,
            len: data.len(),
            fade_in: 0,
            fade_out: 0,
            equal_power: false,
            crossfade: 0,
        });
        self.commit(s)
    }
}
impl Song {
    // 延遲補償若會吃掉整段短錄音，完整保留在起點，避免中斷復原後只剩空軌。
    pub fn add_take(&mut self, key: String, len: usize, at: usize) -> usize {
        let offset = (self.offset_ms.max(0) as usize) * 48;
        let fallback = at.saturating_add(len) <= offset;
        let i = self.add(key, len, true, if fallback { offset } else { at });
        if fallback {
            self.tracks[i].name.push_str("（保留短錄音）");
        }
        i
    }
    pub fn ripple(&mut self, a: usize, b: usize) {
        if b <= a {
            return;
        }
        for t in &mut self.tracks {
            t.remove_range(a, b);
            for c in &mut t.clips {
                if c.at >= b {
                    c.at -= b - a
                }
            }
            for curve in
                t.fx.iter_mut()
                    .flat_map(|slot| slot.automation.values_mut())
            {
                curve.retain(|&(x, _)| x < a || x >= b);
                for (x, _) in curve {
                    if *x >= b {
                        *x -= b - a
                    }
                }
            }
            t.curve.retain(|&(x, _)| x < a || x >= b);
            for (x, _) in &mut t.curve {
                if *x >= b {
                    *x -= b - a
                }
            }
        }
        self.marks.retain(|&x| x < a || x >= b);
        for x in &mut self.marks {
            if *x >= b {
                *x -= b - a
            }
        }
    }
    pub fn split(&mut self, t: usize, k: usize, at: usize) {
        let tr = &mut self.tracks[t];
        let c = tr.clips[k].clone();
        if at > c.at && at < c.end() {
            tr.clips[k] = c.part(c.at, at);
            tr.clips.insert(k + 1, c.part(at, c.end()))
        }
    }
}

impl Project {
    pub fn take(&mut self, take: transport::Take) -> Res<usize> {
        let mut s = self.song.clone();
        let i = s.add_take(take.key.clone(), take.a.samples.len(), take.at);
        self.pool.insert(take.key, take.a);
        if s.tracks[i].clips.is_empty() {
            return Err("錄音短於補償時間，音檔已保留".into());
        }
        let dest = if let Some(t) = take.arm {
            let new = s.tracks.pop().unwrap();
            s.tracks[t].clips.extend(new.clips);
            t
        } else {
            i
        };
        self.commit(s)?;
        std::fs::remove_file(self.dir.join("record.json"))?;
        Ok(dest)
    }
}

impl Song {
    pub fn whole_recipe(&mut self, voice: usize, preset: usize) -> Res<()> {
        if voice == 0
            || voice == MAIN
            || self.tracks.get(voice).is_none_or(|t| t.kind != Kind::Audio)
            || preset >= recipes::NAMES.len()
        {
            return Err("請選擇一條人聲軌".into());
        }
        if [voice, 0, MAIN]
            .into_iter()
            .any(|i| self.tracks[i].frozen.is_some())
        {
            return Err("請先解除軌道凍結".into());
        }
        if self.tracks[0].key.is_none() {
            self.tracks[0].key = Some(voice)
        }
        for (kind, i) in [voice, 0, MAIN].into_iter().enumerate() {
            let tr = &mut self.tracks[i];
            for (id, values) in recipes::recipe(preset * 3 + kind) {
                if tr
                    .fx
                    .iter()
                    .any(|s| matches!(&s.effect,Effect::Core(code,_) if *code==id) || matches!(&s.effect,Effect::Vst(v) if suite::core_id(&v.uid)==Some(id)))
                {
                    continue;
                }
                let params = fx::params(id);
                let mut v = params.iter().map(|p| p.3).collect::<Vec<_>>();
                for (k, x) in values {
                    if k >= params.len() || x < params[k].1 || x > params[k].2 {
                        return Err("效果預設與核心參數不符".into());
                    }
                    v[k] = x
                }
                tr.fx.push(Insert::on(Effect::Core(id, v)));
            }
        }
        Ok(())
    }
}
