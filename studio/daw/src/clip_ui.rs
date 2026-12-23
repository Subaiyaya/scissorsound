// SPDX-License-Identifier: AGPL-3.0-only
//! 一次手勢只在放開時寫入一次歷史。片段座標以音軌及片段索引表示。
use super::*;
type Id = (usize, usize);
#[derive(Default)]
pub(super) struct Pointer {
    pub blade: bool,
    pub alt: bool,
    pub ctrl: bool,
    pub moved: bool,
    pub tip: &'static str,
    hover_target: Option<Act>,
    hint_visible: bool,
    pub rect: Option<Box2>,
    pub proposed: Option<Vec<Id>>,
    pub before: Vec<Id>,
}

impl App {
    pub(super) fn clear_selection(&mut self) {
        self.header_target = None;
        self.clip = None;
        self.edit.selected.clear();
        self.ptr.proposed = None;
        self.range = None;
        self.looping = false;
    }
    pub fn cancel_edit(&mut self) {
        self.preview = None;
        self.update_mix();
        if self.drag.take().is_some() {
            self.edit.selected = std::mem::take(&mut self.ptr.before);
            self.sync_selection();
        } else {
            self.clear_selection()
        }
        self.ptr = Pointer::default();
    }
    fn sync_selection(&mut self) {
        if let Some(&(t, k)) = self.edit.selected.last() {
            if self.t != t {
                self.focus(t)
            }
            self.clip = Some(k)
        } else {
            self.clip = None
        }
    }
    pub(super) fn edit_action(&mut self, a: Act) -> Res<()> {
        let mut s = self.pr.song.clone();
        if self.edit.selected.is_empty() {
            if let Some(k) = self.clip.filter(|k| *k < s.tracks[self.t].clips.len()) {
                self.edit.select(self.t, k, false)
            }
        }
        let before = self.edit.selected.clone();
        let msg = match a {
            CopyClips => {
                self.edit.copy(&s)?;
                "已複製，點時間尺或空白處後按 Ctrl+V 貼上。"
            }
            CutClips => {
                self.edit.cut(&mut s)?;
                "已剪下，可按 Ctrl+V 貼上。"
            }
            PasteClips => {
                self.edit.paste(&mut s, self.t, self.at)?;
                "已在游標貼上。"
            }
            Duplicate => {
                self.edit.duplicate(&mut s)?;
                "已在選取內容後方複製一份。"
            }
            Remove => {
                self.edit.delete(&mut s)?;
                "已刪除所選片段。"
            }
            Split => {
                if self.edit.selected.is_empty() {
                    if let Some(k) = s.tracks[self.t]
                        .clips
                        .iter()
                        .position(|c| c.at < self.at && self.at < c.end())
                    {
                        self.edit.select(self.t, k, false)
                    }
                }
                self.edit.split(&mut s, self.at)?;
                if before.len() <= 1 {
                    self.edit
                        .selected
                        .retain(|&(i, j)| s.tracks[i].clips[j].at == self.at);
                }
                "已在游標剪開。"
            }
            FadeShape => {
                let Some(&(t, k)) = self.edit.selected.first() else {
                    return Err("請先點選片段".into());
                };
                let c = s.tracks[t].clips.get(k).ok_or("請重新選取片段")?;
                let Some(curve) =
                    menu(self.hwnd, &["等功率　適合不同錄音", "線性　適合同一段聲音"])
                else {
                    return Ok(());
                };
                let ms = number(
                    self.hwnd,
                    "交叉淡化毫秒數（0 為整段重疊）",
                    c.crossfade as f32 / 48.,
                    0.,
                    86_400_000.,
                )?;
                self.edit
                    .fade(&mut s, curve == 0, (ms * 48.).round() as usize)?;
                "已調整淡化曲線和交叉長度。"
            }
            _ => return Ok(()),
        };
        if let Err(err) = self.commit_mix(s) {
            self.edit.selected = before;
            return Err(err);
        }
        self.sync_selection();
        if matches!(a, CutClips | CopyClips) {
            let rows = self.pr.song.track_rows();
            if let Some(&(t, k)) = before
                .iter()
                .min_by_key(|&&(id, k)| (rows.iter().position(|&i| i == id), k))
            {
                self.focus(t);
                if a == CopyClips {
                    self.clip = Some(k)
                }
            }
        }
        self.range = None;
        self.looping = false;
        self.status = msg.into();
        self.ptr.tip = "";
        Ok(())
    }
    pub fn wheel_steps(&mut self,delta:i32)->i32{
        self.wheel_delta+=delta;
        let n=self.wheel_delta/120;
        self.wheel_delta%=120;
        n
    }
    pub(super) fn edge_scroll(&mut self)->bool{
        if !matches!(self.drag,Some(Drag::Box|Drag::Range(_)|Drag::Clip(..)))||!self.ptr.moved{return false}
        let Some((x,y))=self.drag_point else{return false};
        let dir=if x>=self.width-24{1}else if x<=LEFT+24{-1}else{return false};
        let before=self.left;
        self.left=(self.left as f64+dir as f64*self.spp*12.).clamp(0.,(RATE*86399) as f64) as usize;
        if before==self.left{return false}
        self.follow=false;
        if matches!(self.drag,Some(Drag::Box)){
            self.mouse.0-=((self.left as f64-before as f64)/self.spp).round() as i32;
        }
        self.motion(x,y);
        true
    }
    pub fn zoom_at(&mut self, x: i32, dir: i32) {
        self.follow=false;
        let x = x.clamp(LEFT, self.width.max(LEFT));
        let anchor = self.raw_pos(x);
        self.spp = (self.spp * 1.25f64.powi(-dir)).clamp(1., 60000.);
        self.left = (anchor as f64 - (x - LEFT) as f64 * self.spp)
            .max(0.)
            .round() as usize;
    }
    pub(super) fn raw_pos(&self, x: i32) -> usize {
        (self.left as f64 + (x - LEFT) as f64 * self.spp)
            .clamp(0., (RATE * 86399) as f64)
            .round() as usize
    }
    fn grid(&self, frame: usize) -> usize {
        if !self.snap || self.ptr.alt {
            return frame;
        }
        let beat = RATE as f64 * 15. / self.pr.song.bpm as f64;
        ((frame as f64 / beat).round() * beat).round() as usize
    }
    pub(super) fn near_edge(&self, raw: usize, ignore: Option<Id>) -> usize {
        if !self.snap || self.ptr.alt {
            return raw;
        }
        let mut best = self.grid(raw);
        let mut radius = (self.spp * 7.).ceil() as usize;
        for (t, tr) in self.pr.song.tracks.iter().enumerate() {
            for (k, c) in tr.clips.iter().enumerate() {
                if Some((t, k)) == ignore {
                    continue;
                }
                for v in [c.at, c.end()] {
                    let d = raw.abs_diff(v);
                    if d <= radius {
                        best = v;
                        radius = d
                    }
                }
            }
        }
        best
    }
    // 上角及對應淡化終點都能拖。極短片段保留中間可抓取的區域。
    fn mode(&self, t: usize, k: usize, x: i32, y: i32) -> u8 {
        let c = &self.pr.song.tracks[t].clips[k];
        let l = self.x(c.at);
        let r = self.x(c.end());
        let edge = 9.min((r - l) / 3);
        let top = (y - TOP) % ROW < 29;
        if top {
            let a = self.x(c.at + c.fade_in.min(c.len));
            let b = self.x(c.end() - c.fade_out.min(c.len));
            if (x - a).abs() < 7 || x - l < edge {
                return 3;
            }
            if (x - b).abs() < 7 || r - x <= edge {
                return 4;
            }
        }
        if x - l < edge {
            1
        } else if r - x <= edge {
            2
        } else {
            0
        }
    }
    pub fn clear_hint(&mut self) -> bool {
        let changed = self.ptr.hint_visible || !self.ptr.tip.is_empty();
        self.ptr.hover_target = None;
        self.ptr.tip = "";
        self.ptr.hint_visible = false;
        changed
    }
    pub fn show_hint(&mut self, x: i32, y: i32) -> bool {
        self.ptr.hint_visible = self.drag.is_none()
            && self.busy.is_none()
            && self.panel.is_none()
            && self.ptr.hover_target.is_some()
            && self.ptr.hover_target == self.hit(x, y);
        self.ptr.hint_visible
    }
    pub(super) fn draw_hint(&self, s: &mut Surface) {
        if !self.ptr.hint_visible || self.panel.is_some() || self.busy.is_some() {
            return;
        }
        let Some(action) = self.ptr.hover_target else {
            return;
        };
        let caption = match action {
            Mute(_) => "靜音",
            Solo(_) => "獨奏",
            Monitor(_) => "輸入監聽",
            Arm(_) => "錄音準備",
            TrackMenu(_) => "軌道選單",
            Pan(_) => "左右聲像，雙擊置中",
            Fader(_) | Vol(_) => "音量，雙擊歸零",
            _ => return,
        };
        if let Some((b, _)) = self.hits.iter().find(|(_, a)| *a == action) {
            let w = 24 + 16 * caption.chars().count() as i32;
            let y = b.1 + (b.3 - 28) / 2;
            s.fill(Box2(LEFT + 9, y + 2, w, 28), self.theme.ink);
            s.fill(Box2(LEFT + 7, y, w, 28), self.theme.panel);
            s.label(Box2(LEFT + 7, y, w, 28), caption, -14, self.theme.ink, true);
        }
    }
    pub unsafe fn hover(&mut self, x: i32, y: i32) -> bool {
        use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
            TrackMouseEvent, TME_HOVER, TME_LEAVE, TRACKMOUSEEVENT,
        };
        let target = self.hit(x, y);
        let (cursor, tip) = match target {
            _ if self.busy.is_some() => (IDC_APPSTARTING, ""),
            Some(Name(MAIN)) => (IDC_HAND, "主輸出固定在下方。"),
            Some(Name(_)) => (IDC_HAND, "點選軌道　雙擊改名，拖曳排序，Delete 刪除軌道。"),
            Some(Add) => (
                IDC_HAND,
                "新增軌道　Ctrl+T 新增人聲，或匯入音檔、加入群組與回送。",
            ),
            Some(Mute(_)) => (IDC_HAND, "M　靜音，暫時關閉這一軌的聲音。"),
            Some(Solo(_)) => (IDC_HAND, "S　獨奏，只聽選擇的軌道與相關路由。"),
            Some(Monitor(_)) => (IDC_HAND, "I　輸入監聽，戴上耳機後再開啟。"),
            Some(Input(_)) => (IDC_HAND, "選擇這一軌的錄音聲道。單支麥克風通常選輸入 1。"),
            Some(Arm(_)) => (
                IDC_HAND,
                "錄音準備　實心紅圈指定錄音軌，全部空心則錄到新軌。",
            ),
            Some(TrackMenu(_)) => (IDC_HAND, "軌道選單　效果、路由與反轉相位。"),
            Some(Vol(_)) => (IDC_HAND, "音量　點一下輸入 dB，雙擊回到 0 dB。"),
            Some(Pan(_)) => (IDC_SIZEWE, "左右拖曳聲像，Shift 細調，雙擊置中。"),
            Some(FxMenu(_)) => (IDC_HAND, "更多操作　移除效果或開啟參數清單。"),
            Some(Bypass(_)) => (IDC_HAND, "切換效果　旁通時保留設定，略過處理。"),
            Some(Zoom(n)) => (
                IDC_HAND,
                if n > 0 {
                    "放大時間軸"
                } else {
                    "縮小時間軸"
                },
            ),
            Some(Play) => (IDC_HAND, "播放或停止　空白鍵"),
            Some(Record) => (
                IDC_HAND,
                "錄音　按 R 開始，按空白鍵停止。未指定軌道會自動新增人聲軌。",
            ),
            Some(Import) => (IDC_HAND, "放入伴奏　匯入 WAV、FLAC 或 MP3。"),
            Some(Export) => (IDC_HAND, "匯出　選擇整首混音或分軌 WAV。"),
            Some(Undo) => (IDC_HAND, "復原上一步　Ctrl+Z"),
            Some(Redo) => (IDC_HAND, "重做上一步　Ctrl+Y"),
            Some(Home) => (IDC_HAND, "回到曲首　Home"),
            Some(Split) => (IDC_HAND, "選取片段後按 S，在游標處剪開。"),
            Some(Comp) => (IDC_HAND, "把選取的人聲片段放入精選人聲軌，並靜音來源軌。"),
            Some(Remove) => (
                IDC_HAND,
                "刪除目前選取的片段、範圍或軌道。可按 Ctrl+Z 復原。",
            ),
            Some(More) => (IDC_HAND, "編輯選單　複製、剪下、貼上、淡化與時間選取。"),
            Some(Fit) => (IDC_HAND, "調整縮放，讓全曲顯示在視窗內。"),
            Some(Chain) => (IDC_HAND, "套用人聲、伴奏與主輸出的整首效果鏈。"),
            Some(LoadVst) => (IDC_HAND, "選擇 VST3 外掛檔案，加入目前軌道。"),
            Some(Auto) => (IDC_HAND, "自動化　沿時間軸調整音量或效果參數。"),
            Some(Route) => (IDC_HAND, "路由　設定輸出、側鏈、群組與回送。"),
            Some(Prev) => (IDC_HAND,"顯示上一頁效果器。"),
            Some(Next) => (IDC_HAND, "顯示下一頁效果器。"),
            Some(Fader(_)) => (IDC_SIZEWE, "拖推桿調音量，雙擊回到 0 dB。"),
            _ if self.active.as_ref().is_some_and(|a| a.recording) => (IDC_ARROW, ""),
            Some(Wave(t, _)) if self.pr.song.tracks[t].frozen.is_some() => {
                (IDC_ARROW, "軌道已凍結，請先解除凍結。")
            }
            Some(Wave(..)) if self.ptr.blade => (IDC_CROSS, "剪刀　點一下剪開，Esc 切回選取。"),
            Some(Wave(t, k)) => match self.mode(t, k, x, y) {
                1 => (IDC_SIZEWE, "左緣　拖曳裁切或還原開頭，Alt 暫停對齊。"),
                2 => (IDC_SIZEWE, "右緣　拖曳裁切或還原結尾，Alt 暫停對齊。"),
                3 => (IDC_SIZENESW, "淡入　向右拉長，拉回開頭可清除。"),
                4 => (IDC_SIZENWSE, "淡出　向左拉長，拉回結尾可清除。"),
                _ => (
                    IDC_SIZEALL,
                    "拖曳移動或跨軌　Ctrl 點選多段／拖曳複製　Shift 拖選時間",
                ),
            },
            Some(Time) if y >= TOP => (
                IDC_CROSS,
                "在空白處拖曳框選片段，Ctrl 可追加，Shift 拖選時間。",
            ),
            Some(Time) => (IDC_IBEAM, "點時間尺移動游標，拖曳可選取時間。"),
            Some(Loop)=>(IDC_HAND,"循環播放　Shift 拖選範圍，按 L 切換。"),
            Some(Metro)=>(IDC_HAND,"開關節拍器"),
            Some(Marker)=>(IDC_HAND,"新增或跳至標記　M"),
            Some(Settings)=>(IDC_HAND,"設定　音訊裝置與介面語言"),
            Some(Open)=>(IDC_HAND,"專案　開啟、儲存或另存新檔"),
            Some(Fx(_)) => (
                IDC_HAND,
                "點名稱開啟設定，拖曳排序，Alt＋點名稱切換旁通。",
            ),
            Some(Snap) => (IDC_HAND, "對齊十六分音符與片段邊緣。拖曳時按住 Alt 暫停。"),
            Some(Blade) => (IDC_HAND, "剪刀工具　點片段直接分割，Esc 離開。"),
            Some(_) => (IDC_HAND, ""),
            None => (IDC_ARROW, ""),
        };
        if !self.hwnd.is_null() {
            SetCursor(LoadCursorW(std::ptr::null_mut(), cursor));
        }
        let changed =
            self.ptr.tip != tip || self.ptr.hover_target != target && self.ptr.hint_visible;
        if self.ptr.hover_target != target {
            self.ptr.hover_target = target;
            self.ptr.hint_visible = false;
            if !self.hwnd.is_null() && !tip.is_empty() {
                let track = matches!(
                    target,
                    Some(
                        Mute(_)
                            | Solo(_)
                            | Monitor(_)
                            | Arm(_)
                            | Vol(_)
                            | Fader(_)
                            | Pan(_)
                            | TrackMenu(_)
                    )
                );
                let mut request = TRACKMOUSEEVENT {
                    cbSize: std::mem::size_of::<TRACKMOUSEEVENT>() as u32,
                    dwFlags: if track {
                        TME_HOVER | TME_LEAVE
                    } else {
                        TME_LEAVE
                    },
                    hwndTrack: self.hwnd,
                    dwHoverTime: 320,
                };
                TrackMouseEvent(&mut request);
            }
        }
        self.ptr.tip = tip;
        changed
    }
    pub fn hold_alt(&mut self, alt: bool) {
        self.ptr.alt = alt
    }
    pub fn down_mod(&mut self, x: i32, y: i32, shift: bool, ctrl: bool, alt: bool) -> Res<()> {
        self.ptr.ctrl = ctrl;
        self.ptr.alt = alt;
        self.down(x, y, shift)
    }
    pub(super) fn begin_clip(
        &mut self,
        t: usize,
        k: usize,
        x: i32,
        y: i32,
        shift: bool,
    ) -> Res<()> {
        self.focus(t);
        self.clip = Some(k);
        self.at = self.pos(x);
        if let Some(r)=&self.active{r.cycle(None);}
        self.seek_live();
        self.range = None;
        self.looping = false;
        if shift {
            self.edit.select(t, k, false);
            self.drag = Some(Drag::Range(self.at));
            return Ok(());
        }
        if self.pr.song.tracks[t].frozen.is_some() {
            return Err("請先解除凍結".into());
        }
        if self.ptr.blade {
            self.edit.select(t, k, false);
            return self.edit_action(Split);
        }
        if !self.edit.selected.contains(&(t, k)) {
            self.edit.select(t, k, self.ptr.ctrl)
        }
        let mode = if self.ptr.ctrl {
            0
        } else {
            self.mode(t, k, x, y)
        };
        self.drag = Some(Drag::Clip(t, k, self.raw_pos(x), mode));
        Ok(())
    }
    pub(super) fn begin_blank(&mut self, x: i32, y: i32, shift: bool) {
        self.at = self.pos(x);
        if let Some(r)=&self.active{r.cycle(None);}
        self.seek_live();
        self.range = None;
        self.looping = false;
        if y < TOP || shift {
            self.drag = Some(Drag::Range(self.at));
        } else {
            let Some(t) = self.track_at(y) else {
                self.clear_selection();
                return;
            };
            if t == MAIN {
                self.clear_selection();
                self.focus(MAIN);
                return;
            }
            if !self.ptr.ctrl {
                self.clear_selection()
            }
            if t < self.pr.song.tracks.len() {
                self.focus(t)
            }
            self.drag = Some(Drag::Box)
        }
    }
    pub(super) fn marquee(&mut self, x: i32, y: i32) {
        let (ox, oy) = self.mouse;
        let x = x.clamp(LEFT, self.width.max(LEFT));
        let y = y.clamp(
            TOP,
            (TOP + (self.rows().saturating_sub(1) as i32) * ROW - 1).max(TOP),
        );
        let row = |v: i32| {
            self.track_at(v)
                .unwrap_or_else(|| self.pr.song.track_rows().last().copied().unwrap_or(MAIN))
        };
        let (first_row, last_row) = (row(y.min(oy)), row(y.max(oy)));
        let (a, b) = (self.raw_pos(x.min(ox)), self.raw_pos(x.max(ox)));
        self.ptr.rect = Some(Box2(x.min(ox), y.min(oy), (x - ox).abs(), (y - oy).abs()));
        self.edit.selected.clone_from(&self.ptr.before);
        self.edit
            .marquee(&self.pr.song, first_row, last_row, a, b, self.ptr.ctrl);
        self.ptr.tip = "";
        self.status = format!("框選 {} 個片段。", self.edit.selected.len())
    }
    pub(super) fn drag_clip(
        &mut self,
        t: usize,
        k: usize,
        origin: usize,
        mode: u8,
        x: i32,
        y: i32,
    ) {
        let raw = self.raw_pos(x);
        self.preview = None;
        self.ptr.proposed = None;
        self.ptr.tip = "";
        if mode == 0 {
            let dest = if y >= TOP && y < self.height - FOOT {
                self.track_at(y).unwrap_or(t)
            } else {
                t
            };
            let old = self.pr.song.tracks[t].clips[k].at;
            let target = (old as i64 + raw as i64 - origin as i64).max(0) as usize;
            let delta = self.grid(target) as i64 - old as i64;
            let snap = if self.snap && !self.ptr.alt {
                (7. * self.spp).ceil() as usize
            } else {
                0
            };
            match self
                .edit
                .preview(&self.pr.song, (t, k), dest, delta, self.ptr.ctrl, snap)
            {
                Ok((s, ids)) => {
                    self.status = format!(
                        "{} {} 個片段　Alt 暫停對齊",
                        if self.ptr.ctrl { "複製" } else { "移動" },
                        ids.len()
                    );
                    self.preview = Some(s);
                    self.ptr.proposed = Some(ids);
                }
                Err(e) => self.status = e.to_string(),
            }
            return;
        }
        let at = self.near_edge(raw, Some((t, k)));
        let mut s = self.pr.song.clone();
        let c = &mut s.tracks[t].clips[k];
        let end = c.end();
        match mode {
            1 => {
                let start = at.clamp(c.at.saturating_sub(c.src), end - 1);
                c.src = c.src + start - c.at;
                c.at = start;
                c.len = end - start;
            }
            2 => {
                c.len = at
                    .saturating_sub(c.at)
                    .clamp(1, self.pr.pool[&c.file].samples.len() - c.src)
            }
            3 => c.fade_in = at.saturating_sub(c.at).min(c.len),
            _ => c.fade_out = end.saturating_sub(at).min(c.len),
        }
        self.status = match mode {
            3 => format!("淡入 {:.1} ms", c.fade_in as f64 / 48.),
            4 => format!("淡出 {:.1} ms", c.fade_out as f64 / 48.),
            _ => format!(
                "片段 {} – {}　{} 個樣本",
                stamp(c.at),
                stamp(c.end()),
                c.len
            ),
        };
        self.preview = Some(s);
    }
    pub(super) fn release_clip(&mut self, d: Option<Drag>) {
        if let Some(Drag::Clip(t, k, _, _)) = d {
            if let Some(ids) = self.ptr.proposed.take() {
                self.edit.selected = ids
            } else if !self.ptr.moved {
                self.edit.selected.clone_from(&self.ptr.before);
                self.edit.select(t, k, self.ptr.ctrl)
            }
            self.sync_selection();
            if !self.ptr.moved && self.edit.selected.len() > 1 {
                self.status = format!("已選 {} 個片段", self.edit.selected.len())
            }
        } else if matches!(d, Some(Drag::Box)) && self.ptr.moved {
            self.sync_selection()
        }
        self.ptr.rect = None;
        self.ptr.ctrl = false;
        self.ptr.alt = false;
        self.ptr.moved = false;
    }
}

// 只在兩段相交的實際範圍畫淡化，曲線及置中位置對應混音器。
pub(super) fn crossfades(s: &Surface, t: &Track, y: i32, x: &impl Fn(usize) -> i32, ink: u32) {
    if t.clips.len() < 2 {
        return;
    }
    let mut clips: Vec<_> = t.clips.iter().collect();
    clips.sort_by_key(|c| c.at);
    for pair in clips.windows(2) {
        let (a, b) = (pair[0], pair[1]);
        if a.at >= b.at || a.end() <= b.at || a.end() >= b.end() {
            continue;
        }
        let overlap = a.end() - b.at;
        let n = if b.crossfade > 0 {
            b.crossfade.min(overlap)
        } else {
            overlap
        };
        let start = b.at + (overlap - n) / 2;
        let l = x(start);
        let r = x(start + n);
        if l >= r || l >= s.w || r < LEFT {
            continue;
        }
        for flip in [false, true] {
            let mut prev: Option<(i32, i32)> = None;
            for i in 0..=24 {
                let xx = l + ((r - l) as f64 * (i as f64 / 24.)).round() as i32;
                let v = if flip { 24 - i } else { i } as f32 / 24.;
                let yy = y + 88 - ((if b.equal_power { v.sqrt() } else { v }) * 58.) as i32;
                if let Some((px, py)) = prev {
                    if xx >= LEFT && px < s.w {
                        s.stroke(px.max(LEFT), py, xx.min(s.w), yy, ink);
                        s.stroke(px.max(LEFT), py + 1, xx.min(s.w), yy + 1, ink);
                    }
                }
                prev = Some((xx, yy));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn session() -> (App, Surface) {
        let dir = Path::new(".local").join("gesture").join(media::id());
        let mut pr = Project::new(dir.clone()).unwrap();
        for i in 0..3 {
            let data = vec![[0.25; 2]; 20000];
            let (file, a) = codec::store(&pr.dir, &data).unwrap();
            pr.insert(file, a, i > 0, 10000).unwrap();
        }
        let mut app = App::new(std::ptr::null_mut(), dir, pr);
        app.spp = 100.;
        let mut canvas = unsafe { Surface::new(1280, 800, 1.).unwrap() };
        app.draw(&mut canvas);
        (app, canvas)
    }
    fn stroke(
        a: &mut App,
        s: &mut Surface,
        from: (i32, i32),
        to: (i32, i32),
        ctrl: bool,
        alt: bool,
    ) {
        a.down_mod(LEFT + from.0, from.1, false, ctrl, alt).unwrap();
        if from != to {
            a.motion(LEFT + to.0, to.1)
        }
        a.up(LEFT + to.0, to.1).unwrap();
        a.draw(s)
    }
    #[test]
    fn tool_trim_fades_and_reopen() {
        let (mut a, mut s) = session();
        let y = TOP + 2 * ROW + 45;
        a.act(Blade).unwrap();
        stroke(&mut a, &mut s, (200, y), (200, y), false, false);
        assert_eq!(a.pr.song.tracks[3].clips.len(), 2);
        assert_eq!(a.pr.song.tracks[3].clips[1].src, 10000);
        a.cancel_edit();
        a.act(Undo).unwrap();
        a.draw(&mut s);
        for (from, to, start, end) in [
            (101, 145, 14500, 30000),
            (146, 100, 10000, 30000),
            (299, 260, 10000, 26000),
            (259, 300, 10000, 30000),
        ] {
            stroke(&mut a, &mut s, (from, y), (to, y), false, false);
            let c = &a.pr.song.tracks[3].clips[0];
            assert_eq!((c.at, c.end(), c.src), (start, end, start - 10000));
        }
        stroke(&mut a, &mut s, (101, y - 30), (122, y - 30), false, false);
        stroke(&mut a, &mut s, (298, y - 30), (259, y - 30), false, false);
        let c = &a.pr.song.tracks[3].clips[0];
        assert_eq!((c.fade_in, c.fade_out), (2200, 4100));
        let (reopened, _) = media::load(&a.pr.dir).unwrap();
        assert_eq!(reopened, a.pr.song);
        a.snap = true;
        assert_eq!(a.near_edge(9800, None), 10000);
        a.hold_alt(true);
        assert_eq!(a.pos(LEFT + 98), 9800);
        let anchor = a.pos(LEFT + 360);
        a.zoom_at(LEFT + 360, 1);
        assert_eq!(anchor, a.pos(LEFT + 360));
    }
    #[test]
    fn multi_edit_and_fifty_undo() {
        let (mut a, mut s) = session();
        let y = TOP + ROW * 2 + 45;
        let initial = a.pr.song.clone();
        for n in 0..50 {
            stroke(
                &mut a,
                &mut s,
                (190 + n * 5, y),
                (195 + n * 5, y),
                false,
                true,
            );
            // 每輪移動五個像素，游標也要跟著累計位移。
            if n == 0 {
                assert_eq!(a.pr.song.tracks[3].clips[0].at, 10500)
            }
        }
        assert_eq!(a.pr.song.tracks[3].clips[0].at, 35000);
        for _ in 0..50 {
            a.act(Undo).unwrap()
        }
        assert_eq!(a.pr.song, initial);
        assert_eq!(media::load(&a.pr.dir).unwrap().0, initial);
        a.draw(&mut s);
        stroke(&mut a, &mut s, (48, y), (268, y + ROW), false, false);
        assert_eq!(a.edit.selected.len(), 2);
        stroke(&mut a, &mut s, (180, y), (450, y), true, false);
        for t in [3, 4] {
            assert_eq!(a.pr.song.tracks[t].clips.len(), 2)
        }
        a.act(CopyClips).unwrap();
        a.act(CutClips).unwrap();
        for t in [3, 4] {
            assert_eq!(a.pr.song.tracks[t].clips.len(), 1)
        }
        a.focus(3);
        a.at = 60000;
        a.act(PasteClips).unwrap();
        for t in [3, 4] {
            assert_eq!(a.pr.song.tracks[t].clips.len(), 2)
        }
        a.act(Duplicate).unwrap();
        for t in [3, 4] {
            assert_eq!(a.pr.song.tracks[t].clips.len(), 3)
        }
        a.act(Remove).unwrap();
        for t in [3, 4] {
            assert_eq!(a.pr.song.tracks[t].clips.len(), 2)
        }
        a.draw(&mut s);
        stroke(&mut a, &mut s, (152, y), (350, y + ROW), false, false);
        assert_eq!(a.pr.song.tracks[3].clips.len(), 1);
        assert_eq!(a.pr.song.tracks[4].clips.len(), 3);
    }
}

#[cfg(test)]
#[test]
fn pinned_output_and_track_actions() -> Res<()> {
    let dir = Path::new(".local").join("pinned").join(media::id());
    let mut pr = Project::new(dir.clone())?;
    let (key, a) = codec::store(&dir, &vec![[0.2; 2]; 2048])?;
    for i in 0..7 {
        pr.insert(key.clone(), a.clone(), i != 0, 0)?;
    }
    drop(a);
    let mut app = App::new(std::ptr::null_mut(), dir.clone(), pr);
    let mut canvas = unsafe { Surface::new(1280, 770, 1.)? };
    app.draw(&mut canvas);
    for first in [0, 1, 2, 4] {
        app.first = first;
        app.draw(&mut canvas);
        let y = app.height - FOOT - ROW + 42;
        assert_eq!(app.track_at(y), Some(MAIN));
        assert_eq!(app.hit(25, y), Some(Mute(MAIN)));
        assert_eq!(app.hit(65, y), Some(Solo(MAIN)));
        for r in 0..app.rows() - 1 {
            let y = TOP + ROW * r as i32 + 42;
            let t = app.track_at(y).unwrap();
            assert_ne!(t, MAIN);
            assert_eq!(app.hit(104, y), Some(Monitor(t)));
            assert_eq!(app.hit(142, y), Some(Arm(t)));
        }
    }
    app.focus(3);
    app.draw(&mut canvas);
    for (x, label) in [
        (25, "靜音"),
        (64, "獨奏"),
        (100, "輸入監聽"),
        (166, "錄音準備"),
    ] {
        let y = TOP + 42;
        unsafe { app.hover(x, y) };
        assert!(app.ptr.tip.contains(label));
        assert!(app.show_hint(x, y));
        app.draw(&mut canvas);
        assert!(app.clear_hint());
    }
    app.act(Arm(3))?;
    app.act(Arm(4))?;
    assert!(!app.pr.song.tracks[3].arm && app.pr.song.tracks[4].arm);
    app.act(RouteOp(7))?;
    assert!(app.pr.song.tracks[4].invert);
    let mut s = app.pr.song.clone();
    s.tracks[4].db = -7.;
    s.tracks[4].pan = -0.2;
    app.pr.commit(s)?;
    app.reset_mix_value(Pan(4))?;
    app.reset_mix_value(Vol(4))?;
    assert_eq!(app.pr.song.tracks[4].db, 0.);
    assert_eq!(app.pr.song.tracks[4].pan, 0.);
    app.act(Undo)?;
    assert_eq!(app.pr.song.tracks[4].db, -7.);
    drop(app);
    std::fs::remove_dir_all(dir)?;
    Ok(())
}
