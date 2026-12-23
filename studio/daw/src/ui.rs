use super::*;
use project::Project;
use std::{
    fs,
    sync::{atomic::Ordering, mpsc, Arc},
    thread,
};
use surface::*;
use windows_sys::Win32::{Foundation::HWND, UI::WindowsAndMessaging::*};
pub const LEFT: i32 = 206;
pub const TOP: i32 = 164;
pub const ROW: i32 = 94;
const NEW_ROW: i32 = 32;
pub const FOOT: i32 = 104;
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Act {
    Enter,
    NewVoice,
    DeleteTrack,
    CopyTrack,
    TrackColor,
    TrackUp,
    TrackDown,
    RenameTrack,
    Chain,
    Cook(usize),
    Render(usize),
    ClosePanel,
    Outside,
    Idle,
    Fader(usize),
    Open,
    Save(bool),
    OpenSong,
    Recent,
    Import,
    Record,
    Play,
    Home,
    Undo,
    Redo,
    Export,
    Settings,
    Configure(usize),
    LoadVst,
    Zoom(i32),
    Snap,
    Split,
    Blade,
    CopyClips,
    CutClips,
    PasteClips,
    Duplicate,
    FadeShape,
    Comp,
    Remove,
    More,
    Loop,
    Metro,
    Marker,
    Add,
    Name(usize),
    Vol(usize),
    Pan(usize),
    Mute(usize),
    Solo(usize),
    Arm(usize),
    Input(usize),
    Monitor(usize),
    TrackMenu(usize),
    AddFx,
    Fx(usize),
    FxMenu(usize),
    Knob(usize, usize),
    KnobNext(usize),
    Bypass(usize),
    Auto,
    Route,
    RouteOp(usize),
    CreatePath(Kind),
    FlipTrack(usize),
    Next,Prev,
    Time,
    Wave(usize, usize),
    New,
    Fit,
}
use Act::*;
#[derive(Clone, Copy)]
pub enum Drag {
    Header(usize),
    Fader(usize),
    Range(usize),
    Box,
    Clip(usize, usize, usize, u8),
    Slot(slot_ui::Gesture),
    Dial(usize, usize, f32),
}
pub enum Job {
    Import(Vec<(String,Arc<Audio>)>,Vec<String>,usize,Option<usize>,bool),
    Plugin(usize, Option<String>, vst::State),

    Done(String),
}
#[path="mix_ui.rs"]
mod mix_ui;
use mix_ui::*;
pub struct App {
    wheel_delta:i32,pub middle:Option<(i32,usize)>,drag_point:Option<(i32,i32)>,
    mix_ui:MixUi,pub fine:bool,
    pub edit: edit::Editor,
    header_target: Option<usize>,
    deleted_track: Option<usize>,
    ptr: clip_ui::Pointer,
    entered: bool,
    recent: Vec<PathBuf>,
    bitrate:u16,
    panel: Option<Act>,
    pub hwnd: HWND,
    pub pr: Project,
    pub root: PathBuf,
    pub theme: Theme,
    pub status: String,
    pub hits: Vec<(Box2, Act)>,
    pub at: usize,
    pub left: usize,
    pub spp: f64,
    pub first: usize,
    pub t: usize,
    pub clip: Option<usize>,
    pub width: i32,
    pub height: i32,
    pub opts: transport::Options,
    probe: Option<transport::Preview>,
    input_level: f32,
    silent: bool,
    pub hardware: bool,
    pub editor: Option<vst::Editor>,
    pitch_save:Option<bool>,
    next_editor:Option<(usize,usize)>,
    remove_editor:bool,
    knob_page: usize,
    pub active: Option<transport::Active>,
    pub busy: Option<mpsc::Receiver<Res<Job>>>,
    pub range: Option<(usize, usize)>,
    reverse_selection: bool,
    pub drag: Option<Drag>,
    pub preview: Option<Song>,
    pub snap: bool,
    pub looping: bool,
    record_view:Option<(usize,f64)>,pub follow:bool,play_start:usize,return_start:bool,
    pub page: usize,
    pub mouse: (i32, i32),
}
pub fn stamp(frame: usize) -> String {
    format!(
        "{:02}:{:02}.{:03}",
        frame / RATE / 60,
        frame / RATE % 60,
        frame % RATE / 48
    )
}
#[path = "clip_ui.rs"]
mod clip_ui;
#[path = "collage.rs"]
mod collage;
#[path = "effect_ui.rs"]
mod effect_ui;
#[path = "slot_ui.rs"]
mod slot_ui;
#[path = "track_ui.rs"]
mod track_ui;
use collage::*;
fn button(
    s: &mut Surface,
    hits: &mut Vec<(Box2, Act)>,
    b: Box2,
    a: Act,
    label: &str,
    color: u32,
    ink: u32,
    size: i32,
) {
    s.fill(b, color);
    if matches!(a,Fx(_)) && label.contains(" (") {
        let (name,role)=label.rsplit_once(" (").unwrap();
        s.label(Box2(b.0,b.1,b.2,18),name,-13,ink,true);
        s.label(Box2(b.0,b.1+17,b.2,17),&format!("({role}"),12,ink,true);
    }else if let Some(icon)=glyph(a,label.starts_with('■')){
        s.typeface(b,icon,-if b.3>=34{23}else{18},ink,true,"Segoe MDL2 Assets");
    }else if matches!(a,Metro|Snap|Split) {
        let x=b.0+b.2/2;let y=b.1+b.3/2;
        let bar=|dx,dy,w,h|s.fill(Box2(x+dx,y+dy,w,h),ink);
        match a {
            Metro=>{
                s.shape(&[(x-9,y+9),(x-3,y-9),(x+2,y-9),(x+8,y+9)],ink);
                s.shape(&[(x-5,y+6),(x,y-6),(x+4,y+6)],color);
                for i in 0..2{s.stroke(x+i,y+4,x+9+i,y-10,ink)}
                bar(4,-7,5,4)
            }
            Snap=>{bar(-8,-8,5,5);bar(3,-8,5,5);bar(-8,-1,5,8);bar(3,-1,5,8);bar(-6,5,12,4)}
            _=>{bar(-10,-5,7,11);bar(3,-5,7,11);bar(-1,-10,2,21)}
        }
    }else{s.label(b, label, size, ink, true);}

    hits.push((b, a));
}
impl App {
    pub fn new(hwnd: HWND, root: PathBuf, mut pr: Project) -> Self {
        let theme=Theme::new();
        let warning=if hwnd.is_null(){None}else{
            suite::reopen(&mut pr,&root,&theme).unwrap_or_else(|e|Some(format!("⚠ 無法升級，已保留原設定 · {e}")))
        };
        Self {
            edit: Default::default(),
            ptr: Default::default(),
            entered: false,
            header_target: None,
            deleted_track: None,
            recent: Self::recent_paths(&root),
            bitrate:320,
            panel: None,
            hwnd,
            pr,
            root,
            theme,
            status: warning.unwrap_or_else(||"拖入 WAV、FLAC 或 MP3，或直接錄一段人聲。".into()),
            hits: vec![],
            at: 0,
            left: 0,
            spp: 960.,
            first: 0,
            t: 1,
            clip: None,
            width: 1200,
            height: 740,
            opts: Default::default(),
            probe: None,
            input_level: 0.,
            silent: false,
            hardware: false,
            editor: None,
            pitch_save:None,
            next_editor:None,remove_editor:false,
            knob_page: 0,
            active: None,
            busy: None,
            range: None,
            reverse_selection: false,
            drag: None,
            wheel_delta:0,middle:None,drag_point:None,
            preview: None,mix_ui:MixUi::default(),fine:false,
            snap: false,
            looping: false,record_view:None,follow:true,play_start:0,return_start:false,
            page: 0,
            mouse: (0, 0),
        }
    }
    pub fn pos(&self, x: i32) -> usize {
        self.near_edge(self.raw_pos(x), None)
    }
    pub fn x(&self, f: usize) -> i32 {
        LEFT + ((f as f64 - self.left as f64) / self.spp).round() as i32
    }
    pub fn hit(&self, x: i32, y: i32) -> Option<Act> {
        self.hits
            .iter()
            .rev()
            .find(|(b, _)| b.hit(x, y))
            .map(|p| p.1)
    }
    pub fn rows(&self) -> usize {
        ((self.height - FOOT - TOP - NEW_ROW) / ROW).max(1) as usize
    }
    // 主輸出的內部索引保持不變。捲動、拖曳與命中都用同一組顯示列。
    pub fn track_at(&self, y: i32) -> Option<usize> {
        if y < TOP || y >= self.height - FOOT {
            return None;
        }
        if y >= self.height - FOOT - ROW {
            return Some(MAIN);
        }
        let row = ((y - TOP) / ROW) as usize;
        if row >= self.rows().saturating_sub(1) {
            return None;
        }
        let rank = self.first + row;
        self.pr.song.track_rows().get(rank).copied()
    }
    pub fn focus(&mut self, i: usize) {
        self.header_target = None;
        let ids = self.pr.song.track_rows();
        let i = if i == MAIN || ids.contains(&i) {
            i
        } else {
            ids.first().copied().unwrap_or(MAIN)
        };
        self.t = i;
        self.page = 0;
        self.clip = None;
        if i == MAIN {
            return;
        }
        let rank = ids.iter().position(|&id| id == i).unwrap();
        let visible = self.rows().saturating_sub(1).max(1);
        self.first = self.first.clamp((rank + 1).saturating_sub(visible), rank);
    }
    pub fn reset_mix_value(&mut self, a: Act) -> Res<()> {
        if self.busy.is_some() || self.drag.is_some() || self.panel.is_some() {
            return Ok(());
        }
        let mut song = self.pr.song.clone();
        match a {
            Vol(i) | Fader(i) => {
                self.change_volume(song.tracks.get_mut(i).ok_or("請重新選取音軌")?, 0.)
            }
            Pan(i) => song.tracks.get_mut(i).ok_or("請重新選取音軌")?.pan = 0.,
            _ => return Ok(()),
        }
        self.commit_mix(song)
    }
    pub fn fit(&mut self) {
        self.left = 0;
        let len = self
            .pr
            .song
            .tracks
            .iter()
            .flat_map(|t| &t.clips)
            .map(Clip::end)
            .max()
            .unwrap_or(0);
        self.spp = (len.max(RATE * 5) as f64 / (self.width - LEFT - 24).max(80) as f64).max(1.)
    }
    pub fn draw(&mut self, s: &mut Surface) {
        self.width = s.w;
        self.height = s.h;
        let (w, h) = (s.w, s.h);

        self.read_peaks();
        self.hits.clear();
        s.fill(Box2(0, 0, w + 1, h + 1), self.theme.paper);
        if !self.entered
            && self.pr.song.tracks.len() == 3
            && self.pr.song.tracks.iter().all(|t| t.clips.is_empty())
            && self.active.is_none()
        {
            self.cover(s);
            self.overlay(s);
            return;
        }
        self.entered = true;
        self.header(s);
        let th = &self.theme;
        let song = self.preview.as_ref().unwrap_or(&self.pr.song);
        let rows = self.rows();
        let visible = song.track_rows();
        self.first = self.first.min((visible.len() + 1).saturating_sub(rows));
        let shown: Vec<_> = visible
            .iter()
            .copied()
            .skip(self.first)
            .take(rows.saturating_sub(1))
            .enumerate()
            .map(|(row, i)| (i, &song.tracks[i], TOP + ROW * row as i32))
            .chain(std::iter::once((MAIN, &song.tracks[MAIN], h - FOOT - ROW)))
            .collect();
        let hits = &mut self.hits;
        let (ink, muted, panel, line, mint, red, yellow) = (
            th.ink, th.muted, th.panel, th.line, th.mint, th.red, th.yellow,
        );
        macro_rules! btn {
            ($x:expr,$y:expr,$w:expr,$h:expr,$act:expr,$str:expr,$bg:expr,$fg:expr,$sz:expr) => {{
                let b = Box2($x, $y, $w, $h);
                button(s, hits, b, $act, $str, $bg, $fg, $sz);
            }};
        }
        let mut x = 14;
        for (a, label, active, bw) in [
            (Undo, "復原", false, 51),
            (Redo, "重做", false, 51),
            (Split, "剪開 S", false, 64),
            (Blade, "剪刀", self.ptr.blade, 53),
            (Comp, "挑這句", false, 64),
            (Remove, "刪除", false, 56),
            (More, "編輯 ▾", false, 64),
            (Loop, "循環", self.looping, 50),
            (Snap, "對齊", self.snap, 50),
            (Marker, "標記", false, 49),
            (Metro, "節拍器", self.opts.click, 62),
            (Zoom(-1), "－", false, 38),
            (Zoom(1), "＋", false, 38),
            (Fit, "全曲", false, 54),
        ] {
            btn!(
                x,
                104,
                bw,
                31,
                a,
                label,
                if active { yellow } else { panel },
                ink,
                -14
            );
            x += bw + 4
        }

        if w - x >= 292 && song.tracks[self.t].frozen.is_none() {
            btn!(x + 4, 104, 87, 31, LoadVst, "＋ VST3", SKY, ink, -14);
            x += 95;
        }
        if self.t != MAIN && self.t != 0 && song.tracks[self.t].kind == Kind::Audio {
            btn!(
                w - 196,
                104,
                182,
                31,
                Chain,
                "一鍵完成整首",
                COCOA,
                panel,
                -16
            );
        } else {
            s.label(
                Box2(x + 6, 104, w - x - 18, 31),
                "選擇人聲軌即可套用整首效果鏈",
                14,
                muted,
                true,
            );
        }
        let foot = h - FOOT;
        s.fill(Box2(0, 139, w, foot - 139), PLOT);
        let count = visible.len();
        let last = (self.first + rows.saturating_sub(1)).min(count);
        let summary = if count == 0 {
            "尚無軌道".into()
        } else if count > rows.saturating_sub(1) {
            format!("音軌 {}–{} / {}　滾輪捲動", self.first + 1, last, count)
        } else {
            format!("音軌　{count}")
        };
        s.fill(Box2(0, 139, LEFT, 25), SLATE);
        s.label(Box2(0, 139, LEFT, 25), &summary, -13, AXIS, true);
        let origin = self.left;
        let spp = self.spp;
        let xof = |f: usize| LEFT + ((f as f64 - origin as f64) / spp).round() as i32;
        let ticks = [
            48usize, 240, 480, 2400, 4800, 12000, 24000, 48000, 96000, 240000, 480000, 960000,
            1440000, 2880000, 5760000,
        ];
        let step = ticks
            .into_iter()
            .find(|&v| v as f64 / spp > 85.)
            .unwrap_or(5760000);
        hits.push((Box2(LEFT, 139, w - LEFT, foot - 139), Time));
        if self.snap {
            let unit = RATE as f64 * 15. / song.bpm as f64;
            let mut spacing = unit;
            while spacing / spp < 15. {
                spacing *= 2.
            }
            let mut v = (origin as f64 / spacing).ceil() * spacing;
            while xof(v.round() as usize) < w {
                let tick = xof(v.round() as usize);
                s.fill(Box2(tick, 157, 1, 6), AXIS);
                s.fill(Box2(tick, TOP, 1, foot - TOP), SLATE);
                v += spacing;
            }
        }
        let mut f = origin.div_ceil(step) * step;
        while xof(f) < w {
            let x = xof(f);
            if x + 72 >= w {
                break;
            }
            s.fill(Box2(x, 142, 1, foot - 142), GRID);
            s.label(Box2(x + 5, 138, 89, 26), &stamp(f), 12, AXIS, false);
            f += step;
        }
        if let Some((a, b)) = self.range {
            let l = xof(a).max(LEFT);
            let r = xof(b).min(w);
            if r > l {
                s.fill(Box2(l, 157, r - l, 6), yellow)
            }
        }
        for &m in &song.marks {
            let x = xof(m);
            if x >= LEFT && x < w {
                s.fill(Box2(x, 139, 2, foot - 139), th.blue);
                s.fill(Box2(x, 139, 13, 8), th.blue)
            }
        }
        let add_y = foot - ROW - NEW_ROW;
        s.fill(Box2(0, add_y, w, NEW_ROW), SLATE);
        btn!(
            6,
            add_y + 2,
            LEFT - 12,
            28,
            Add,
            "＋ 新增軌道",
            ORANGE,
            ink,
            -16
        );
        if self.deleted_track.is_some() && self.active.is_none() {
            s.label(
                Box2(LEFT + 12, add_y, 212, NEW_ROW),
                "已刪除軌道，原音檔已保留",
                -14,
                panel,
                false,
            );
            btn!(
                LEFT + 228,
                add_y + 2,
                144,
                28,
                Undo,
                "復原  Ctrl+Z",
                yellow,
                ink,
                -14
            );
        } else {
            let guide = if self.silent {
                "⚠ 無訊號或音量極低！請在「音訊裝置」選實體介面，確認輸入 1／2、接線與增益。".into()
            } else if self.active.as_ref().is_some_and(|r| r.recording) {
                let target = song
                    .tracks
                    .iter()
                    .find(|t| t.arm)
                    .map_or("新的人聲軌", |t| t.name.as_str());
                format!("●  錄音中　{target}　｜　按空白鍵停止並儲存")
            } else if let Some(t) = song.tracks.iter().find(|t| t.arm) {
                format!(
                    "已準備錄到「{}」　｜　按上方「錄音」開始，空白鍵停止",
                    t.name
                )
            } else {
                "Ctrl+T 新增人聲軌　｜　拖入音檔新增音訊軌　｜　按灰圈指定錄音軌，或直接按「錄音」另錄一軌".into()
            };
            s.label(
                Box2(LEFT + 12, add_y, w - LEFT - 18, NEW_ROW),
                &guide,
                14,
                panel,
                false,
            );
        }
        for &(i, t, y) in &shown {
            let selected = i == self.t;

            let color = t.color.map(rgb).unwrap_or_else(|| match i {
                0 => mint,
                1 | 3 => ORANGE,
                MAIN => yellow,
                _ => [SKY, rgb(0xE9C7E8), mint][(i - 4) % 3],
            });
            s.fill(Box2(0, y, w, 1), GRID);
            s.fill(Box2(0, y + 1, LEFT - 1, ROW - 1), SLATE);
            if i == MAIN {
                s.fill(Box2(0, y, w, 3), yellow)
            }
            s.fill(Box2(0, y + 1, 4, ROW - 1), color);
            btn!(
                10,
                y + 4,
                148,
                25,
                Name(i),
                if i == MAIN { "主輸出" } else { &t.name },
                if selected { color } else { SLATE },
                if selected { ink } else { panel },
                -16
            );
            // 三點直接繪製，避免字型把「⋯」縮成不易看見的小字。
            let menu_box = Box2(162, y + 4, 35, 25);
            hits.push((menu_box, TrackMenu(i)));
            s.fill(menu_box, GRID);
            for dx in [171, 178, 185] {
                s.fill(Box2(dx, y + 15, 3, 3), panel)
            }
            for (j, (a, label, active, on)) in [
                (Mute(i), "M", t.mute, rgb(0xFFB544)),
                (Solo(i), "S", t.solo, SKY),
                (Monitor(i), "I", t.monitor, mint),
            ]
            .into_iter()
            .enumerate()
            {
                if j == 2 && t.kind != Kind::Audio {
                    continue;
                }
                let x = 10 + j as i32 * 38;
                btn!(
                    x,
                    y + 32,
                    34,
                    24,
                    a,
                    label,
                    if active { on } else { GRID },
                    if active { ink } else { panel },
                    -15
                );
                if active {
                    // 除了底色，使用內框與底線提示按下狀態。
                    s.fill(Box2(x + 5, y + 52, 24, 2), ink);
                    s.fill(Box2(x, y + 32, 2, 24), panel);
                    s.fill(Box2(x, y + 32, 34, 2), panel);
                }
            }
            if t.kind == Kind::Audio {
                let recording = t.arm && self.active.as_ref().is_some_and(|r| r.recording);
                let b = Box2(124, y + 32, if t.invert { 49 } else { 72 }, 24);
                hits.push((b, Arm(i)));
                s.fill(b, if recording { rgb(0xB32628) } else { GRID });
                let cx = if recording { 135 } else { b.0 + b.2 / 2 };
                for dy in -7i32..=7 {
                    let dx = ((49 - dy * dy) as f64).sqrt() as i32;
                    s.fill(
                        Box2(cx - dx, y + 44 + dy, 2 * dx + 1, 1),
                        if recording {
                            panel
                        } else if t.arm {
                            rgb(0xFF4F49)
                        } else {
                            rgb(0xB9C1C5)
                        },
                    );
                    if !t.arm && dy.abs() <= 5 {
                        let r = ((25 - dy * dy) as f64).sqrt() as i32;
                        s.fill(Box2(cx - r, y + 44 + dy, 2 * r + 1, 1), GRID)
                    }
                }
                if recording {
                    for dy in -5i32..=5 {
                        let dx = ((25 - dy * dy) as f64).sqrt() as i32;
                        s.fill(Box2(cx - dx, y + 44 + dy, 2 * dx + 1, 1), rgb(0xEE281D));
                    }
                    s.label(
                        Box2(143, y + 32, b.2 - 19, 24),
                        if t.invert { "錄音" } else { "錄音中" },
                        -12,
                        panel,
                        true,
                    );
                }
            }
            if t.invert {
                s.label(Box2(174, y + 32, 24, 24), "Ø", -15, yellow, true);
            }
            let pan = (t.pan * 100.).round() as i32;
            let pan_label = match pan {
                0 => "C".into(),
                v if v < 0 => format!("L{}", -v),
                v => format!("R{v}"),
            };
            btn!(
                10,
                y + 57,
                81,
                20,
                Vol(i),
                &format!("{:+.1} dB", value(&t.curve, self.at, t.db)),
                SLATE,
                panel,
                -13
            );
            btn!(92, y + 57, 39, 20, Pan(i), &pan_label, SLATE, AXIS, 12);
            s.fill(Box2(95,y+74,32,1),AXIS);
            s.fill(Box2(110+(t.pan*15.).round() as i32,y+72,3,4),yellow);
            if t.kind == Kind::Audio {
                let label = match t.input_channel.unwrap_or(self.opts.channel) {
                    1 => "輸入 2 ▾",
                    2 => "1+2 ▾",
                    _ => "輸入 1 ▾",
                };
                btn!(
                    132,
                    y + 57,
                    65,
                    20,
                    Input(i),
                    label,
                    if t.arm { mint } else { GRID },
                    if t.arm { ink } else { panel },
                    -12
                );
            }
            let slider = Box2(10, y + 77, 186, 16);
            hits.push((slider, Fader(i)));
            let thumb = fader_pos(value(&t.curve, self.at, t.db));
            s.fill(Box2(12, y + 82, 180, 4), GRID);
            s.fill(Box2(12, y + 82, thumb, 4), color);
            s.fill(Box2(9 + thumb, y + 77, 7, 14), panel);
            let meter=&self.mix_ui.meters[i];
            let peak=meter.db;
            let peak = if t.arm && t.kind == Kind::Audio {
                self.input_level
            } else {
                peak
            };
            s.fill(Box2(11, y + 89, 185, 5), GRID);
            s.fill(
                Box2(11, y + 89, level(peak, 185), 5),
                if peak > 1. { red } else { mint },
            );
            if meter.hold>0.{s.fill(Box2(11+level(meter.hold,183),y+89,2,5),yellow);}
            if meter.clip{s.fill(Box2(189,y+89,7,5),red);}
            if t.clips.is_empty() {
                let hint = if i == 0 {
                    &th.tag
                } else if i == 1 {
                    "點波形按 S 剪開，拖曳兩端裁切。按住 Shift 拖選一句，再按「挑這句」放到這裡。"
                } else if i == MAIN {
                    "所有音軌在這裡混合。點左側「主輸出」再按「加效果」，完成後按右上角「匯出」。"
                } else {
                    if t.kind == Kind::Audio {
                        "按左側灰圈指定這一軌，再按上方「錄音」。"
                    } else {
                        "點左側軌名後，從下方調整效果與路由。"
                    }
                };
                s.label(
                    Box2(LEFT + 21, y + 30, w - LEFT - 40, 38),
                    hint,
                    16,
                    AXIS,
                    false,
                );
            }
            for (k, c) in t.clips.iter().enumerate() {
                let x = xof(c.at);
                let end = xof(c.end());
                let l = x.max(LEFT);
                let r = end.max(x + 1).min(w);
                if l >= r {
                    continue;
                }
                let b = Box2(l, y + 6, r - l, 88);
                s.fill(b, color);
                hits.push((b, Wave(i, k)));
                let marked = self.ptr.proposed.as_ref().unwrap_or(&self.edit.selected);
                if marked.contains(&(i, k))
                    || (marked.is_empty() && selected && self.clip == Some(k))
                {
                    s.fill(Box2(l, y + 6, r - l, 4), red);
                    s.fill(Box2(l, y + 91, r - l, 3), red)
                }
                if let Some(audio) = self.pr.pool.get(&c.file) {
                    // 遠觀時每根線代表完整時間窗，保留瞬態。放大後回到逐像素顯示。
                    let stride = if spp >= 480. {
                        3
                    } else if spp >= 96. {
                        2
                    } else {
                        1
                    };
                    for u in (l..r).step_by(stride) {
                        let start = if u == l && x >= LEFT {
                            c.at
                        } else {
                            origin + ((u - LEFT) as f64 * spp) as usize
                        };
                        let j = start.saturating_sub(c.at);
                        if j >= c.len {
                            continue;
                        }
                        let a = c.src + j;
                        let stop = if u + stride as i32 >= r && end <= w {
                            c.end()
                        } else {
                            origin + (((u - LEFT) as usize + stride) as f64 * spp).ceil() as usize
                        };
                        let [lo, hi] =
                            audio.range(a, c.src + stop.saturating_sub(c.at).clamp(j + 1, c.len));
                        let top = y + 57 - (hi.clamp(-1., 1.) * 31.) as i32;
                        let bot = y + 57 - (lo.clamp(-1., 1.) * 31.) as i32;
                        s.fill(Box2(u, top, 1, bot - top + 1), ink);
                    }
                }
                s.label(
                    Box2(l + 9, y + 10, r - l - 16, 19),
                    &format!("{}    {:.2} 秒", t.name, c.len as f64 / RATE as f64),
                    -12,
                    ink,
                    false,
                );
                for (edge, inner) in [
                    (x, xof(c.at + c.fade_in.min(c.len))),
                    (end - 1, xof(c.end() - c.fade_out.min(c.len))),
                ] {
                    if edge >= LEFT && edge < w {
                        s.fill(Box2(edge, y + 9, 2, 81), ink);
                        if edge != inner {
                            let mut prev = (edge, y + 88);
                            for j in 1..=18 {
                                let f = j as f32 / 18.;
                                let xx = edge + ((inner - edge) as f32 * f) as i32;
                                let yy = y + 88
                                    - (if c.equal_power { f.sqrt() } else { f } * 67.) as i32;
                                s.stroke(prev.0.clamp(LEFT, w), prev.1, xx.clamp(LEFT, w), yy, red);
                                prev = (xx, yy);
                            }
                            if inner > LEFT && inner < w {
                                s.fill(Box2(inner - 3, y + 16, 7, 8), red)
                            }
                        }
                        s.fill(
                            Box2(if edge == x { edge + 1 } else { edge - 7 }, y + 10, 7, 8),
                            panel,
                        )
                    }
                }
            }
        }
        for &(_, t, y) in &shown {
            if let Some((a, b)) = self.range {
                let l = xof(a).max(LEFT);
                let r = xof(b).min(w);
                if r > l {
                    for x in (l..r).step_by(7) {
                        s.fill(Box2(x, y + 2, 1, ROW - 4), rgb(0x4185D4))
                    }
                    s.fill(Box2(l, y + 2, 2, ROW - 4), rgb(0x4185D4));
                    s.fill(Box2(r - 2, y + 2, 2, ROW - 4), rgb(0x4185D4));
                }
            }
            clip_ui::crossfades(s, t, y, &xof, yellow);
            let mut prev: Option<(i32, i32)> = None;
            for &(f, db) in &t.curve {
                let x = xof(f);
                let v = y + 8 + ((12. - db).clamp(0., 72.) * 1.1) as i32;
                if let Some((px, py)) = prev {
                    if x >= LEFT && px < w {
                        s.stroke(px.max(LEFT), py, x.min(w), v, red)
                    }
                }
                if x >= LEFT && x < w {
                    s.fill(Box2(x - 3, v - 3, 7, 7), red)
                }
                prev = Some((x, v));
            }
        }
        let cursor = xof(self.at);
        if cursor >= LEFT && cursor < w {
            s.fill(Box2(cursor, 143, 2, add_y - 143), panel);
            s.shape(
                &[(cursor - 6, 139), (cursor + 8, 139), (cursor + 1, 151)],
                yellow,
            )
        }
        s.fill(Box2(0, foot, w, FOOT), th.paper);
        s.fill(Box2(0, foot, w, 1), ink);
        let tr = &song.tracks[self.t];
        btn!(
            12,
            foot + 5,
            182,
            35,
            Route,
            &format!(
                "路由  /  {}  ▾",
                if self.t == MAIN {
                    "主輸出"
                } else {
                    &tr.name
                }
            ),
            ink,
            panel,
            -15
        );
        btn!(205, foot + 5, 113, 35, AddFx, "＋ 加效果", yellow, ink, -15);
        btn!(323, foot + 5, 95, 35, Auto, "自動化", panel, ink, -14);
        let cap = slot_ui::capacity(w);
        self.page = self.page.min(tr.fx.len().saturating_sub(1) / cap);
        let start = self.page * cap;
        for (j, slot) in tr.fx.iter().enumerate().skip(start).take(cap) {
            let x = slot_ui::START + slot_ui::STEP * (j - start) as i32;
            let name = match &slot.effect {
                Effect::Core(id, _) => th
                    .effects
                    .get(*id as usize)
                    .map_or("未知效果", |s|effect_name(s)),
                Effect::Vst(v) => {
                    if vst::available(v) {
                        effect_name(&v.name)
                    } else {
                        "缺少 VST3"
                    }
                }
                Effect::Duck(_) => "側鏈閃避",
                _ => "測試",
            };
            btn!(
                x,
                foot + 5,
                104,
                35,
                Fx(j),
                name,
                if slot.bypass { line } else { mint },
                ink,
                -13
            );
            btn!(
                x + 105,
                foot + 5,
                42,
                35,
                Bypass(j),
                if slot.bypass { "" } else { "啟用" },
                panel,
                ink,
                -13
            );
            if slot.bypass{
                s.shape(&[(x+104,foot+15),(x+149,foot+9),(x+149,foot+29),(x+104,foot+35)],yellow);
                s.label(Box2(x+105,foot+11,42,22),"旁通",-12,ink,true);
            }
            if self.editor.as_ref().is_some_and(|e|e.id==slot.editor_id){
                s.fill(Box2(x,foot+37,104,3),yellow);
            }
            btn!(x + 148, foot + 5, 25, 35, FxMenu(j), "⋯", panel, ink, -15);
        }
        if tr.fx.len() > cap {
            btn!(w-58,foot+5,24,22,Prev,"←",panel,ink,-14);
            btn!(w-33,foot+5,24,22,Next,"→",panel,ink,-14);
            s.label(Box2(w-58,foot+27,49,15),&format!("{}/{}",self.page+1,tr.fx.len().div_ceil(cap)),11,ink,true);
        }
        if tr.fx.is_empty() {
            s.label(
                Box2(437, foot + 4, w - 452, 36),
                "點「加效果」插入效果器　／　拖曳排序　／　點「啟用」切換旁通",
                14,
                muted,
                false,
            );
        }
        let drag_note = self.slot_marker(s);
        let deferred = self.active.as_ref().is_some_and(|run| run.deferred());
        let info = if let Some((a, b)) = self.range {
            format!("已選 {} – {}　", stamp(a), stamp(b))
        } else {
            String::new()
        };
        let guide = if drag_note.is_none() && self.active.is_none()
            && self.busy.is_none()
            && self.ptr.tip.is_empty()
            && self.status.chars().count() < 48
            && self.range.is_none()
        {
            "Ctrl 點選多段　Ctrl 拖曳複製　Alt 暫停對齊　Shift 拖選時間"
        } else {
            ""
        };
        let pad = if guide.is_empty() { 0 } else { 453 };
        s.label(
            Box2(w - pad, foot + 42, pad - 10, 27),
            guide,
            13,
            muted,
            true,
        );
        s.label(
            Box2(15, foot + 42, w - 30 - pad, 27),
            &format!(
                "{}{}",
                info,
                if let Some(note) = drag_note {
                    note
                } else if deferred {
                    slot_ui::DEFERRED
                } else if self.silent {
                    "⚠ 無訊號或音量過低，請檢查麥克風、增益及選用聲道。"
                } else if self.ptr.tip.is_empty() || self.busy.is_some() {
                    &self.status
                } else {
                    self.ptr.tip
                }
            ),
            -14,
            ink,
            false,
        );

        if let Some(Box2(l, t, w, h)) = self.ptr.rect {
            for line in [
                Box2(l, t, w, 2),
                Box2(l, t + h, w, 2),
                Box2(l, t, 2, h),
                Box2(l + w, t, 2, h),
            ] {
                s.fill(line, yellow)
            }
        }
        self.meters(s, foot + 70);
        if matches!(self.drag,Some(Drag::Fader(_))){
            let (x,y)=self.mix_ui.point;
            let b=Box2((x+14).clamp(0,(w-100).max(0)),(y-32).max(0),98,25);
            let label=if matches!(self.mix_ui.action,Some(Pan(_))){format!("{:+.0}",self.mix_ui.value*100.)}else{format!("{:+.2} dB",self.mix_ui.value)};
            s.fill(b,yellow);s.label(b,&label,14,ink,true);
        }
        self.draw_hint(s);
        self.overlay(s);
    }
}

// −90 到 −12 dB 的低段，以及 −12 到 +12 dB 的精調段。
fn fader_pos(db: f32) -> i32 {
    (if db < -12. {
        (db + 90.) * 90. / 78.
    } else {
        90. + (db + 12.) * 90. / 24.
    })
    .round()
    .clamp(0., 180.) as i32
}
impl App {
    pub fn entered(&self) -> bool {
        self.entered && self.panel.is_none()
    }
    pub fn dismiss(&mut self) -> bool {
        self.panel.take().is_some()
    }
    fn mix_position(&self) -> usize {
        self.active
            .as_ref()
            .map_or(self.at, |a| a.pos.load(Ordering::Relaxed))
    }
    fn update_mix(&self) {
        if let Some(a) = &self.active {
            a.update(&self.pr)
        }
    }
    fn preview_mix(&self) {
        if let Some(a) = &self.active {
            if let Some(song) = &self.preview {
                a.preview(song, &self.pr.pool)
            } else {
                a.update(&self.pr)
            }
        }
    }
    pub(crate) fn commit_mix(&mut self, song: Song) -> Res<()> {
        #[cfg(test)] let notify=std::time::Instant::now();
        let changed = song != self.pr.song;
        let active = &self.active;
        let result = self.pr.commit_notifying(song, |next,pool| {
            if let Some(a) = active { a.preview(next, pool); }
            #[cfg(test)] crate::perf::log("notify",notify);
        });
        if result.is_err() {
            // 驗證或任一落盤步驟失敗，撤回預覽並保留復原紀錄。
            self.update_mix();
        } else if changed {
            self.deleted_track = None;
        }
        result
    }
    fn write_point(points: &mut Vec<(usize, f32)>, at: usize, v: f32) {
        match points.binary_search_by_key(&at, |p| p.0) {
            Ok(i) => points[i].1 = v,
            Err(i) => points.insert(i, (at, v)),
        }
    }
    fn change_volume(&self, tr: &mut Track, db: f32) {
        if tr.curve.is_empty() {
            tr.db = db
        } else {
            Self::write_point(&mut tr.curve, self.mix_position(), db)
        }
    }
    fn fader(&mut self, track: usize, x: i32) {
        let mut song = self.pr.song.clone();
        let u = (x - 12).clamp(0, 180) as f32;
        let db = if u < 90. {
            u * 78. / 90. - 90.
        } else {
            (u - 90.) * 24. / 90. - 12.
        };
        self.change_volume(&mut song.tracks[track], (db * 10.).round() / 10.);
        self.preview = Some(song);
        self.preview_mix();
    }
    pub(super) fn export_mix(&mut self, path: PathBuf, youtube: bool) {
        let s = self.pr.song.clone();
        let pool = self.pr.pool.clone();
        self.job("正在混音並量測響度…", move || {
            Ok(Job::Done(codec::export(&s, &pool, &path, MAIN, youtube)?))
        });
    }
    pub(super) fn save_editor_state(
        &mut self,
        track: usize,
        index: usize,
        state: vst::State,
    ) -> Res<()> {
        let mut song = self.pr.song.clone();
        let slot = song
            .tracks
            .get_mut(track)
            .and_then(|t| t.fx.get_mut(index))
            .ok_or("找不到原本的插槽")?;
        if !matches!(&slot.effect,Effect::Vst(old) if old.uid==state.uid) {
            return Err("外掛識別碼不同，已保留原狀".into());
        }
        slot.effect = Effect::Vst(state);
        self.commit_mix(song)
    }
    pub fn add_pitch(&mut self,track:usize)->Res<()> {
        if self.editor.is_some(){return Err("請先關閉目前的外掛視窗".into())}
        self.scan(suite::path(suite::PITCH),track,None);
        Ok(())
    }
    pub(super) fn scan(&mut self, path: PathBuf, track: usize, expected: Option<String>) {
        let root = self.root.clone();
        let dir = self.pr.dir.clone();
        let song = self.pr.song.clone();
        self.job(
            "自動存檔後掃描 VST3，最久等候 12 秒…",
            move || {
                media::save(&dir, &song)
                    .map_err(|err| format!("無法自動存檔，已取消掃描。{err}"))?;
                media::atomic(
                    &dir.join("before-vst.cook.bak"),
                    &serde_json::to_vec(&song)?,
                )
                .map_err(|err| format!("無法保留插入前備份，已取消掃描。{err}"))?;
                let state = vst::scan(&path, &root).map_err(|e| format!("VST3 掃描失敗，{e}"))?;
                if path==suite::path(suite::PITCH) && state.uid!=suite::PITCH_UID {
                    return Err("Pitch Rescuer 識別碼不符，已取消插入".into())
                }
                Ok(Job::Plugin(track, expected, state))
            },
        );
    }
    fn job<F: FnOnce() -> Res<Job> + Send + 'static>(&mut self, status: &str, f: F) {
        let (tx, rx) = mpsc::channel();
        self.busy = Some(rx);
        self.status = status.into();
        thread::spawn(move || {
            let _ = tx.send(f());
        });
    }
    pub fn import(&mut self, path: PathBuf) -> Res<()> {
        self.import_file(path, false)
    }
    pub fn import_file(&mut self, path: PathBuf, new_track: bool) -> Res<()> {
        self.import_many(vec![path],self.at,None,new_track)
    }
    pub fn drop_files(&mut self,paths:Vec<PathBuf>,x:i32,y:i32)->Res<()>{
        if paths.len()==1 && paths[0].file_name().is_some_and(|s|s=="song.cook"){
            return self.dropped(paths[0].clone())
        }
        let target=self.track_at(y).filter(|&t|paths.len()==1&&self.pr.song.tracks[t].kind==Kind::Audio);
        let at=if self.entered(){self.raw_pos(x.max(LEFT))}else{0};
        let new=self.entered()||paths.len()>1;
        self.import_many(paths,at,target,new)
    }
    fn import_many(&mut self,paths:Vec<PathBuf>,at:usize,target:Option<usize>,new_track:bool)->Res<()> {
        if self.busy.is_some()
            || self.active.is_some()
            || self.panel.is_some()
            || self.drag.is_some()
        {
            return Err("請先停止播放或等待處理完成".into());
        }
        let dir = self.pr.dir.clone();
        self.job("正在整理音檔與波形…", move || {
            let mut ok=vec![];let mut bad=vec![];
            for path in paths{
                match codec::decode(&path).and_then(|a|codec::store(&dir,&a)){
                    Ok(item)=>ok.push(item),
                    Err(e)=>bad.push(format!("{} ({e})",path.file_name().unwrap_or_default().to_string_lossy()))
                }
            }
            Ok(Job::Import(ok,bad,at,target,new_track))
        });
        Ok(())
    }
    pub fn stop_at_start(&mut self)->Res<()>{
        if self.active.is_some(){self.return_start=true;}
        self.act(Play)
    }
    fn seek_live(&mut self){
        self.follow=true;
        if let Some(r)=&self.active {r.seek(self.at)}
        if self.at<self.left || self.x(self.at)>self.width-18 {
            self.left=self.at.saturating_sub(((self.width-LEFT).max(0) as f64*self.spp*0.1) as usize)
        }
    }
    pub fn tick(&mut self) -> Res<bool> {
        use mpsc::TryRecvError::*;
        let page_changed = self.turn_slot_page() | self.edge_scroll();
        let editor_changed = if self.drag.is_none() {
            self.editor_tick()?
        } else {
            false
        };
        if self.hardware
            && self.active.is_none()
            && self.entered
            && self
                .pr
                .song
                .tracks
                .iter()
                .any(|t| t.arm && t.kind == Kind::Audio)
        {
            let opts = self.opts.routed(&self.pr.song);
            if self.probe.as_ref().is_none_or(|p| p.opts != opts) {
                self.probe = None;
                self.input_level = 0.;
                self.probe = Some(transport::Preview::start(opts))
            }
        } else {
            self.probe = None
        }
        if let Some(p) = &self.probe {
            if let Ok(r) = p.result.try_recv() {
                r?
            }
        }
        let meter = self
            .active
            .as_ref()
            .map(|r| &r.meter)
            .or_else(|| self.probe.as_ref().map(|p| &p.meter));
        self.input_level = meter.map_or(0., |m| m.read().max(self.input_level * 0.82));
        self.silent = meter.is_some_and(|m| m.warn());
        if let Some(rx) = &self.busy {
            match rx.try_recv() {
                Err(Empty) => {}
                other => {
                    self.busy = None;
                    match other?? {
                        Job::Import(items,bad,at,target,new_track)=>{
                            let empty=self.pr.song.tracks.iter().all(|t|t.clips.is_empty());
                            let mut song=self.pr.song.clone();
                            let mut last=None;
                            for (f,a) in items{
                                let mut t=song.add_audio(f.clone(),a.samples.len(),false,at,new_track);
                                if let Some(dest)=target{
                                    if dest!=t{
                                        let tail=song.tracks.pop().unwrap();
                                        song.tracks[dest].clips.extend(tail.clips);
                                        t=dest;
                                    }
                                }
                                self.pr.pool.insert(f,a);
                                last=Some(t)
                            }
                            if let Some(t)=last{
                                self.commit_mix(song)?;
                                if !self.entered{self.enter_workspace()?}
                                self.clear_selection();self.focus(t);
                                self.clip=self.pr.song.tracks[t].clips.len().checked_sub(1);
                                if empty{self.fit()}
                                self.status="已加入音軌，按錄音就能跟著唱。".into();
                            }
                            if !bad.is_empty(){self.status=format!("匯入失敗檔案　{}",bad.join("、"));}
                        }
                        Job::Plugin(track, expected, state) => {
                            if let Some(uid) = expected {
                                if uid != state.uid {
                                    return Err("外掛識別碼不同，已保留原狀".into());
                                }
                                self.update_mix();
                                self.status = format!("已重新連結 {}", state.name);
                            } else {
                                let mut song = self.pr.song.clone();
                                let pitch=state.uid==suite::PITCH_UID;
                                let name = state.name.clone();
                                song.tracks[track].fx.push(Insert::on(Effect::Vst(state)));
                                self.commit_mix(song)?;
                                if pitch && self.t==track && self.editor.is_none(){
                                    let i=self.pr.song.tracks[track].fx.len()-1;
                                    self.page=i/slot_ui::capacity(self.width);
                                    self.show_effect(i)?;
                                    self.editor.as_mut().ok_or("無法開啟 Pitch Rescuer")?.arm_pitch()?;
                                    self.status="Pitch 已準備錄入，播放人聲後按停止即可看到音高，關閉外掛視窗會儲存。".into();
                                    return Ok(true);
                                }
                                self.status = format!(
                                    "已加入 {name}，插入前已備份。播放時外掛故障可能使程式關閉。"
                                );
                            }
                        }
                        Job::Done(s) => self.status = s,
                    }
                    return Ok(true);
                }
            }
        }
        if let Some(a) = &self.active {
            if a.deferred(){
                self.status=slot_ui::DEFERRED.into()
            } else if a.live_error.load(Ordering::Relaxed) {
                self.status = "⚠ 混音更新失敗，仍在播放上一版。請復原或檢查效果與路由。".into()
            }
            self.at = a.pos.load(Ordering::Relaxed);
            if a.recording { self.record_view.get_or_insert((self.left,self.spp)); }
            if self.follow && (self.x(self.at) > self.width - 18 || self.at < self.left) {
                self.left=self.at.saturating_sub(((self.width-LEFT).max(0) as f64*self.spp*0.1) as usize)
            }
            match a.done.try_recv() {
                Err(Empty) => {}
                r => {
                    let quiet = a.recording && a.meter.quiet() && self.hardware;
                    self.silent = false;
                    let errors = a.dropouts.load(Ordering::Relaxed);
                    let interrupted = a.interrupted.load(Ordering::Acquire);
                    self.active = None;
                    if let Some((left,spp))=self.record_view.take(){self.left=left;self.spp=spp;}
                    if let Some(take) = r?? {
                        self.deleted_track = None;
                        self.at=take.at;
                        let t = self.pr.take(take)?;
                        self.clear_selection();
                        self.focus(t);
                        self.clip = self.pr.song.tracks[t].clips.len().checked_sub(1);
                        if let Some(k)=self.clip{self.edit.select(t,k,false);}
                        if interrupted {
                            self.status = "裝置或效果中斷，已保留錄音前段，請檢查裝置。".into();
                            return Ok(true);
                        }
                        self.status =
                            "錄音已儲存。點波形後按 S 剪開，或直接按「一鍵完成整首」。".into();
                    } else {
                        if self.return_start{self.at=self.play_start;self.seek_live();}
                        self.status = "已停止".into()
                    }
                    if quiet {
                        self.status =
                            "⚠ 輸入電平極低，已保留錄音。請檢查輸入 1、增益與麥克風接線。".into()
                    } else if errors != 0 {
                        self.status =
                            format!("裝置緩衝有 {errors} 個樣本未能即時處理，請檢查錄音。")
                    }
                }
            }
            return Ok(true);
        }
        Ok(page_changed || editor_changed || self.probe.is_some() || self.mix_ui.main.iter().chain(&self.mix_ui.meters).any(|m|m.db>0.||m.hold>0.))
    }
    fn switch(&mut self, pr: Project) -> Res<()> {
        if pr.dir==self.pr.dir {return Ok(())}
        if !self.confirm_save()? {return Ok(())}
        let root = self.root.clone();
        let hwnd = self.hwnd;
        let hardware = self.hardware;
        let opts = self.opts.clone();
        *self = Self::new(hwnd, root, pr);
        self.hardware = hardware;
        self.opts = opts;
        self.fit();
        if self.status.starts_with('⚠'){return self.enter_workspace()}
        self.status = "專案已開啟，每次編輯會自動儲存。".into();
        if self
            .pr
            .song
            .tracks
            .iter()
            .flat_map(|t| &t.fx)
            .any(|s| matches!(&s.effect,Effect::Vst(v) if !vst::available(v)))
        {
            self.status = "未指定的 VST3 已旁通，點效果重新指定檔案。".into();
        }
        self.enter_workspace()
    }
    fn recent_paths(root: &Path) -> Vec<PathBuf> {
        let mut dirs = fs::read(root.join("recent.json"))
            .ok()
            .and_then(|v| serde_json::from_slice::<Vec<PathBuf>>(&v).ok())
            .unwrap_or_default();
        
        dirs.truncate(10);
        dirs
    }
    pub fn enter_workspace(&mut self) -> Res<()> {
        self.entered = true;
        self.remember()
    }
    pub fn dropped(&mut self, path: PathBuf) -> Res<()> {
        if path.file_name().is_some_and(|f| f == "song.cook") {
            if self.active.is_some()
                || self.editor.is_some()
                || self.busy.is_some()
                || self.drag.is_some()
                || self.panel.is_some()
            {
                return Err("請先停止工作再切換專案".into());
            }
            self.switch(Project::open(
                path.parent().ok_or("專案路徑錯誤")?.to_path_buf(),
            )?)
        } else {
            self.import(path)
        }
    }
    pub fn remember(&mut self) -> Res<()> {
        self.recent.retain(|p| *p != self.pr.dir);
        self.recent.insert(0, self.pr.dir.clone());
        self.recent.truncate(10);
        media::atomic(
            &self.root.join("recent.json"),
            &serde_json::to_vec(&self.recent)?,
        )?;
        media::atomic(
            &self.root.join("last.txt"),
            self.pr.dir.to_string_lossy().as_bytes(),
        )
    }
    pub fn act(&mut self, a: Act) -> Res<()> {
        if let Some(run) = &self.active {
            if matches!(a, Play | Record) {
                run.stop.store(true, Ordering::Release);
                return Ok(());
            }
        }
        if self.panel.is_some()
            && !(matches!(self.panel, Some(Fx(_))) && a == Play)
            && !matches!(
                a,
                ClosePanel
                    | Outside
                    | Idle
                    | Cook(_)
                    | Render(_)
                    | RouteOp(_)
                    | CreatePath(_)
                    | KnobNext(_)
                    | Bypass(_)
                    | Configure(_)
            )
        {
            return Ok(());
        }
        let h = self.hwnd;
        let t = self.t;
        let mut s = self.pr.song.clone();
        if self.editor.is_some() && matches!(a, New | OpenSong | Recent | Open) {
            return Err("請先關閉外掛視窗，儲存參數後再切換專案。".into());
        }
        if self.drag.is_some() {
            return Err("請先放開滑鼠完成拖曳".into());
        }
        if self.busy.is_some() {
            return Err("正在處理檔案，請稍候".into());
        }
        if let Some(run) = &self.active {
            let mix = matches!(
                a,
                Name(_)
                    | TrackColor
                    | RenameTrack
                    | NewVoice
                    | Add
                    | DeleteTrack
                    | CopyTrack
                    | TrackUp
                    | TrackDown
                    | Vol(_)
                    | Pan(_)
                    | Mute(_)
                    | Solo(_)
                    | FlipTrack(_)
                    | TrackMenu(_)
                    | Route
                    | RouteOp(_)
                    | CreatePath(_)
                    | Auto
                    | Fx(_)
                    | FxMenu(_)
                    | KnobNext(_)
                    | Bypass(_)
                    | Next | Prev
                    | AddFx
                    | LoadVst
                    | Chain
                    | Cook(_)
                    | ClosePanel
                    | Outside
                    | Idle
                    | Zoom(_)
                    | Fit
                    | Snap | Save(_)
            );
            let edit = matches!(
                a,
                Undo | Redo | Home | Loop | Metro | Marker
                    | Split
                    | Blade
                    | Duplicate
                    | CopyClips
                    | PasteClips
                    | CutClips
                    | Remove
                    | FadeShape
            );
            if !mix && (!edit || run.recording) {
                return Err("請先停止播放或錄音再使用這項功能".into());
            }
        }
        if let Some(i) = match a {
            Mute(i) | Solo(i) | Arm(i) | Monitor(i) | FlipTrack(i) | Name(i) | Vol(i) | Pan(i)
            | TrackMenu(i) => Some(i),
            _ => None,
        } {
            if i != self.t {
                self.clear_selection();
                self.focus(i)
            }
        }
        match a {
            OpenSong => {
                if let Some(path) = choose(h, "*.cook", false) {
                    if path.file_name().and_then(|x| x.to_str()) != Some("song.cook") {
                        return Err("請選擇專案資料夾中的 song.cook".into());
                    }
                    self.dropped(path)?
                }
                return Ok(());
            }
            Save(copy) => {
                self.flush_editor()?;
                if let Some(e)=self.editor.as_mut().filter(|e|e.is_pitch()){
                    e.close()?;
                    self.pitch_save=Some(copy);
                    self.status="正在背景儲存 Pitch 修音與專案…".into();
                }else{self.save_project(copy)?;}
                return Ok(())
            }
            Open | Recent => match self.project_menu(a==Recent) {
                Some(0) => return self.act(OpenSong),
                Some(4) => return self.act(Save(false)),
                Some(5) => return self.act(Save(true)),
                Some(i @ 10..=19) => {
                    let path=self.recent[i-10].clone();
                    if path!=self.pr.dir {self.switch(Project::open(path)?)?}
                    return Ok(())
                }
                Some(i @ 20..=29) => {
                    self.recent.remove(i-20);
                    media::atomic(&self.root.join("recent.json"), &serde_json::to_vec(&self.recent)?)?;
                }
                Some(1) => return self.act(New),
                Some(2) => {
                    std::process::Command::new("explorer.exe")
                        .arg(&self.pr.dir)
                        .spawn()?;
                }
                Some(3) => unsafe {
                    MessageBoxW(h,wide(&i18n::tr("蘇白　AGPLv3\n音訊時間軸、延遲補償與節拍器改自 Xirius 1.1.0-beta.52。主機採 rust-vst3-host 0.12.0。\n完整來源、調整項目與第三方授權請見 NOTICE。\n炒鍋圖與版面設計原作「用炒鍋拌勻人聲和伴奏」蘇白，CC BY 4.0。\n原生重排及點陣化，https://creativecommons.org/licenses/by/4.0/")).as_ptr(),wide(&self.theme.name).as_ptr(),MB_OK);
                },
                _ => {}
            },
            New => {
                let Some(name) = ask(h, "新專案名稱", "我的翻唱") else {
                    return Ok(());
                };
                if name.trim().is_empty()
                    || name.contains(['/', '\\', ':'])
                    || name.starts_with('.')
                {
                    return Err("請換一個資料夾名稱".into());
                }
                self.switch(Project::new(self.root.join(name.trim()))?)?
            }
            Import => {
                if let Some(path) = choose(h, "*.wav;*.flac;*.mp3", false) {
                    return self.import(path);
                }
            }
            Record | Play => {
                if self.editor.as_ref().is_some_and(|e|e.saving_pitch()){return Err("Pitch 正在儲存，請稍候".into())}
                let rec = a == Record;
                if !rec && s.len() == 0 {
                    return Err("先放伴奏或錄一段人聲".into());
                }
                if !rec && self.at >= s.len() {
                    self.at = 0;
                    self.left = 0
                }
                self.probe = None;
                self.input_level = 0.;
                self.silent = false;
                let mut opts = self.opts.routed(&s);
                if self.looping {
                    opts.cycle = self.range
                }
                if rec && !self.entered {
                    self.enter_workspace()?
                }
                self.record_view=rec.then_some((self.left,self.spp));
                self.play_start=opts.cycle.filter(|_|!rec).map_or(self.at,|p|p.0);self.return_start=false;self.follow=true;
                self.active = Some(transport::Active::start(&self.pr, self.at, rec, opts, None));
                self.status = if rec {
                    "錄音中，按空白鍵停止。"
                } else {
                    "播放中，按空白鍵停止。"
                }
                .into();
            }
            Home => {
                self.at = 0;
                self.left = 0;self.seek_live()
            }
            Undo | Redo => {
                self.flush_editor()?;
                self.pr.undo(a == Redo)?;
                if let Some(e)=&mut self.editor {
                    if let Some(slot)=self.pr.song.tracks.iter().flat_map(|t|&t.fx).find(|s|s.editor_id==e.id){
                        if let Effect::Vst(v)=&slot.effect {e.sync(v)?;}
                    }
                }
                self.update_mix();
                self.clear_selection();
                self.ptr.tip = "";
                let deleted = self.deleted_track.take().filter(|_| a == Undo);
                self.focus(deleted.unwrap_or(self.t).min(self.pr.song.tracks.len() - 1));
                self.status = if deleted.is_some() {
                    format!(
                        "已復原「{}」及原本的效果與路由。",
                        self.pr.song.tracks[self.t].name
                    )
                } else {
                    "已自動儲存".into()
                }
            }
            Zoom(dir) => {
                let old = self.x(self.at);
                self.spp = (self.spp * if dir > 0 { 0.67 } else { 1.5 }).clamp(1., 60000.);
                self.left = (self.at as f64 - (old - LEFT) as f64 * self.spp).max(0.) as usize
            }
            Fit => self.fit(),
            Snap => self.snap = !self.snap,
            Loop => {
                if self.range.is_none(){
                    self.range=self.clip.and_then(|i|s.tracks[t].clips.get(i)).map(|c|(c.at,c.end()));
                }
                if self.range.is_none() {
                    return Err("先按住 Shift 拖選循環範圍".into());
                }
                self.looping = !self.looping;
                if let Some(r)=&self.active{r.cycle(self.range.filter(|_|self.looping));}
            }
            Metro => {self.opts.click = !self.opts.click;if let Some(r)=&self.active{r.click(self.opts.click)}},
            Marker => {
                let mut labels = vec!["在這裡加標記".into()];
                labels.extend(s.marks.iter().map(|&f| stamp(f)));
                if let Some(i) = popup(h, &labels) {
                    if i == 0 {
                        s.marks.push(self.at);
                        s.marks.sort_unstable();
                        s.marks.dedup()
                    } else {
                        self.at = s.marks[i - 1];
                        self.seek_live();
                    }
                }
            }
            Blade => {
                self.ptr.blade = !self.ptr.blade;
                self.status = if self.ptr.blade {
                    "剪刀開啟，點片段分割。按 Esc 切回選取。"
                } else {
                    "已切回選取工具。"
                }
                .into();
                return Ok(());
            }
            CopyClips | CutClips | PasteClips | Duplicate | FadeShape | Split => {
                return self.edit_action(a)
            }
            Remove
                if self.header_target == Some(t)
                    && self.clip.is_none()
                    && self.range.is_none()
                    && self.edit.selected.is_empty() =>
            {
                return self.track_action(DeleteTrack)
            }
            Remove if self.range.is_none() => return self.edit_action(a),
            Remove | Comp => {
                if s.tracks[t].frozen.is_some() {
                    return Err("請先解除凍結".into());
                }
                if a == Remove && self.range.is_some() {
                    let (a, b) = self.range.take().unwrap();
                    s.tracks[t].remove_range(a, b)
                } else {
                    let k = self
                        .clip
                        .filter(|&k| k < s.tracks[t].clips.len())
                        .ok_or("請先選一個片段")?;
                    match a {
                        Remove => {
                            s.tracks[t].clips.remove(k);
                        }
                        _ => {
                            let (a, b) = self.range.unwrap_or((0, usize::MAX));
                            if !s.comp(t, k, a, b) {
                                return Err("請在新錄的人聲軌上挑選一句".into());
                            }
                            self.focus(1);
                            self.range = None;
                            self.looping = false;
                            self.status =
                                "已放進精選人聲並靜音來源軌，其他未選取的錄音可按 M 靜音。".into();
                        }
                    }
                }
                self.clear_selection();
            }
            More => match menu(
                h,
                &[
                    "波紋刪除選區（全部軌道）",
                    "保留選取部分",
                    "片段淡入長度",
                    "片段淡出長度",
                    "前往指定時間",
                    "清除選取",
                    "複製　Ctrl+C",
                    "剪下　Ctrl+X",
                    "貼上　Ctrl+V",
                    "複製一份　Ctrl+D",
                    "淡化曲線與交叉長度…",
                ],
            ) {
                Some(0) => {
                    let (a, b) = self.range.take().ok_or("先按 Shift 拖選範圍")?;
                    if s.tracks.iter().any(|t| t.frozen.is_some()) {
                        return Err("請先解除軌道凍結".into());
                    }
                    self.clear_selection();
                    s.ripple(a, b);
                    self.at = a;
                    self.clip = None;
                }
                Some(i @ 1..=3) => {
                    if s.tracks[t].frozen.is_some() {
                        return Err("請先解除凍結".into());
                    }
                    let c = s.tracks[t]
                        .clips
                        .get_mut(self.clip.ok_or("請先選取片段")?)
                        .ok_or("找不到片段")?;
                    if i == 1 {
                        let (a, b) = self.range.ok_or("先按 Shift 拖選範圍")?;
                        if a.max(c.at) < b.min(c.end()) {
                            *c = c.part(a.max(c.at), b.min(c.end()))
                        }
                    } else {
                        let max = c.len as f32 / 48.;
                        let v = if i == 2 {
                            &mut c.fade_in
                        } else {
                            &mut c.fade_out
                        };
                        *v = (number(h, "淡化長度（毫秒）", *v as f32 / 48., 0., max)? * 48.)
                            .round() as usize
                    }
                }
                Some(4) => {
                    self.at = (number(h, "前往第幾秒", self.at as f32 / RATE as f32, 0., 86399.)?
                        * RATE as f32) as usize;
                    self.left = self.at.saturating_sub(RATE)
                }
                Some(5) => self.clear_selection(),
                Some(i @ 6..=10) => {
                    return self.edit_action(
                        [CopyClips, CutClips, PasteClips, Duplicate, FadeShape][i - 6],
                    )
                }
                _ => {}
            },
            Settings => {
                self.panel = Some(Settings);
                return Ok(());
            }
            Configure(21)=>{
                if let Some(i)=menu(h,&["320 kbps","256 kbps","192 kbps","128 kbps"]){
                    self.bitrate=[320,256,192,128][i];
                }
                return Ok(())
            }
            Configure(20)=>{
                if let Some(i)=menu(h,&i18n::LANGS){
                    media::atomic(&self.root.join("language.txt"),i18n::CODES[i].as_bytes())?;
                    i18n::set(i);
                }
                return Ok(())
            }
            Configure(option) => {
                self.dismiss();
                match option {
                    0 => {
                        s.offset_ms = number(
                            h,
                            "錄音延遲補償（毫秒，正值提前）",
                            s.offset_ms as f32,
                            -2000.,
                            2000.,
                        )?
                        .round() as i32
                    }
                    1 => s.bpm = number(h, "每分鐘拍數", s.bpm as f32, 30., 300.)?.round() as u32,
                    2 | 3 if !self.opts.asio.is_empty() => {
                        let names = transport::drivers();
                        if let Some(j) = popup(h, &names) {
                            self.opts.asio = names[j].clone()
                        }
                    }
                    i @ 2..=3 => {
                        let mut list = transport::devices(i == 2)?;
                        list.insert(0, "系統預設".into());
                        if let Some(j) = popup(h, &list) {
                            let name = if j == 0 {
                                String::new()
                            } else {
                                list[j].clone()
                            };
                            if i == 2 {
                                self.opts.input = name
                            } else {
                                self.opts.output = name
                            }
                        }
                    }
                    4 => {
                        if let Some(j) =
                            menu(h, &["輸入 1（單聲道）", "輸入 2（單聲道）", "1+2 立體聲"])
                        {
                            self.opts.channel = j;
                            if let Some(t) = s.tracks.iter_mut().find(|t| t.arm) {
                                t.input_channel = None
                            }
                        }
                    }
                    7 => {
                        if let Some(j) = menu(h, &["WASAPI", "ASIO"]) {
                            if j == 0 {
                                self.opts.asio.clear()
                            } else {
                                let names = transport::drivers();
                                if names.is_empty() {
                                    self.opts.asio.clear();
                                    self.status = "找不到 ASIO 驅動程式，已改用 WASAPI。".into()
                                } else if let Some(k) = popup(h, &names) {
                                    self.opts.asio = names[k].clone()
                                }
                            }
                        }
                    }
                    8 => {
                        if let Some(j) = menu(
                            h,
                            &[
                                "自動（跟隨裝置）",
                                "44100 Hz",
                                "48000 Hz",
                                "88200 Hz",
                                "96000 Hz",
                            ],
                        ) {
                            self.opts.sample_rate = [0, 44100, 48000, 88200, 96000][j]
                        }
                    }
                    9 => {
                        if let Some(j) =
                            menu(h, &["64", "128", "256", "512", "1024", "2048", "4096"])
                        {
                            self.opts.buffer = 64 << j
                        }
                    }
                    10 => {
                        if let Some(j) = menu(h, &["1+2", "3+4", "5+6", "7+8"]) {
                            self.opts.pair = j * 2
                        }
                    }
                    6 => self.opts.full_monitor = !self.opts.full_monitor,
                    5 => {
                        let (a, b) = self.range.ok_or("按住 Shift 拖選原拍點到錄下的拍點")?;
                        let (reference, captured) = if self.reverse_selection {
                            (b, a)
                        } else {
                            (a, b)
                        };
                        s.offset_ms = transport::calibrate(s.offset_ms, reference, captured)?;
                        self.status =
                            format!("錄音補償累計 {:+} 毫秒，正值提前，負值延後。", s.offset_ms);
                    }
                    _ => {}
                }
                self.probe = None;
                self.opts.save(&self.root)?;
                self.panel = Some(Settings);
            }
            Idle => return Ok(()),
            Enter => return self.enter_workspace(),
            ClosePanel | Outside => {
                self.dismiss();
                return Ok(());
            }
            Chain | Export | Route => {
                if a == Export && s.len() == 0 {
                    return Err("請先加入伴奏或人聲".into());
                }
                self.panel = Some(a);
                return Ok(());
            }
            Cook(style) => {
                self.dismiss();
                s.whole_recipe(t, style)?;
                let warning=suite::upgrade(&mut s,Some(&self.pr.song),&self.root,&self.theme)?;
                self.commit_mix(s)?;
                self.page = 0;
                self.status = warning.unwrap_or_else(||"已加入整首效果鏈，保留既有同款效果與側鏈。按復原可取消。".into());
                return Ok(());
            }
            Render(mode) => {
                self.dismiss();
                if matches!(mode,5|6) {
                    let rate=self.bitrate;
                    if let Some(path)=choose(h,"*.mp3",true){
                        if !path.extension().is_some_and(|e|e.eq_ignore_ascii_case("mp3")){return Err("副檔名不符合選擇的格式".into())}
                        let pool=self.pr.pool.clone();
                        self.job("正在混音並量測響度…",move ||Ok(Job::Done(codec::export_rate(&s,&pool,&path,MAIN,mode==5,rate)?)));
                    }
                } else if mode == 4 {
                    let pool = self.pr.pool.clone();
                    let dir = self
                        .pr
                        .dir
                        .join(format!("分軌-{}", media::id().trim_end_matches(".pcm")));
                    self.job("分軌匯出中…", move || {
                        fs::create_dir(&dir)?;
                        for tr in &mut s.tracks {
                            tr.solo = false;
                            tr.mute = false
                        }
                        for (i, tr) in s.tracks.iter().enumerate() {
                            if tr.kind == Kind::Audio && !tr.clips.is_empty() {
                                codec::export(
                                    &s,
                                    &pool,
                                    &dir.join(format!("軌道-{:02}.wav", i + 1)),
                                    i,
                                    false,
                                )?;
                            }
                        }
                        Ok(Job::Done("已在專案資料夾建立分軌檔案。".into()))
                    });
                } else if let Some(path) =
                    choose(h, if mode % 2 == 0 { "*.wav" } else { "*.flac" }, true)
                {
                    if !path.extension().is_some_and(|e| {
                        e.eq_ignore_ascii_case(if mode % 2 == 0 { "wav" } else { "flac" })
                    }) {
                        return Err("副檔名不符合選擇的格式".into());
                    }
                    self.export_mix(path, mode < 2);
                }
                return Ok(());
            }
            Add | NewVoice | DeleteTrack | CopyTrack | TrackColor | TrackUp | TrackDown
            | RenameTrack => return self.track_action(a),
            Name(i) => {
                self.clear_selection();
                self.focus(i);
                self.header_target = Some(i);
                self.status = if i == MAIN {
                    "主輸出固定在下方。可在下方加入效果。"
                } else {
                    "已選取軌道。拖曳軌名排序，雙擊改名，Delete 刪除軌道。"
                }
                .into();
            }
            Vol(i) => {
                let tr = &mut s.tracks[i];
                let v = number(h, "音量（dB）", value(&tr.curve, self.at, tr.db), -90., 12.)?;
                self.change_volume(tr, v)
            }
            Pan(i) => {
                s.tracks[i].pan = number(
                    h,
                    "左右（−100 到 100）",
                    s.tracks[i].pan * 100.,
                    -100.,
                    100.,
                )? / 100.
            }
            Mute(i) => s.tracks[i].mute ^= true,
            Solo(i) => s.tracks[i].solo ^= true,
            Input(i) => {
                if let Some(j) = menu(
                    h,
                    &[
                        "輸入 1（單聲道）",
                        "輸入 2（單聲道）",
                        "1+2 立體聲",
                        "跟隨音訊裝置設定",
                    ],
                ) {
                    s.tracks[i].input_channel = (j < 3).then_some(j);
                    self.status = "已設定軌道輸入，按灰圈準備並查看電平。".into()
                }
            }
            Arm(i) => {
                let on = !s.tracks[i].arm;
                for tr in &mut s.tracks {
                    tr.arm = false
                }
                s.tracks[i].arm = on;
                self.probe = None;
                self.status = if on {
                    format!("已選「{}」錄音。按上方「錄音」開始。", s.tracks[i].name)
                } else {
                    "已取消指定，下次錄音會新增一軌。".into()
                }
            }
            Monitor(i) => {
                if s.tracks[i].monitor
                    || unsafe {
                        MessageBoxW(
                            h,
                            wide(&i18n::tr("請先戴上耳機以免回授。播放或錄音時會開啟輸入裝置。")).as_ptr(),
                            wide(&i18n::tr("耳機監聽")).as_ptr(),
                            MB_OKCANCEL,
                        ) == IDOK
                    }
                {
                    s.tracks[i].monitor ^= true
                }
            }
            FlipTrack(i) => s.tracks[i].invert ^= true,
            CreatePath(kind @ (Kind::Group | Kind::Return)) => {
                self.dismiss();
                if t == MAIN {
                    return Err("主輸出不能送回上游".into());
                }
                let dest = s.tracks.len();
                let mut bus = Track::new(format!(
                    "{} {}",
                    if kind == Kind::Group {
                        "群組"
                    } else {
                        "殘響回送"
                    },
                    dest + 1
                ));
                bus.kind = kind;
                if kind == Kind::Group {
                    bus.output = s.tracks[t].output;
                    s.tracks[t].output = Some(dest);
                } else {
                    // 平行殘響只送濕聲，不讓乾聲重疊。
                    let mut values: Vec<_> = fx::params(8).iter().map(|v| v.3).collect();
                    *values.get_mut(2).ok_or("無法取得殘響混合參數")? = 100.;
                    bus.fx.push(Insert::on(Effect::Core(8, values)));
                    s.tracks[t].sends.push(SendTo {
                        to: dest,
                        pre: false,
                        db: -15.,
                    });
                }
                self.status = format!("已接到「{}」，可在路由面板調整。", bus.name);
                s.tracks.push(bus);
                if !h.is_null(){
                    if let Some(note)=suite::upgrade(&mut s,Some(&self.pr.song),&self.root,&self.theme)?{self.status=note}
                }
                self.commit_mix(s)?;
                self.panel = Some(Route);
                return Ok(());
            }
            RouteOp(_) | TrackMenu(_) => {
                self.dismiss();
                let i = self.t;
                let phase = if s.tracks[i].invert {
                    "✓ 反轉相位"
                } else {
                    "反轉相位"
                };
                let items: &[(usize, &str)] = if i == MAIN {
                    &[(1, "加效果"), (2, "側鏈來源"), (7, phase)]
                } else {
                    &[
                        (0, "重新命名"),
                        (8, "複製軌道"),
                        (9, "改顏色"),
                        (10, "上移"),
                        (11, "下移"),
                        (12, "刪除軌道　Delete"),
                        (1, "加效果"),
                        (2, "側鏈來源"),
                        (3, "輸出至…"),
                        (4, "新增傳送…"),
                        (5, "管理傳送"),
                        (6, "凍結／解除凍結"),
                        (7, phase),
                    ]
                };
                let choice = if let RouteOp(op) = a {
                    Some(op)
                } else {
                    menu(h, &items.iter().map(|x| x.1).collect::<Vec<_>>()).map(|j| items[j].0)
                };
                match choice {
                    Some(0) => return self.act(RenameTrack),
                    Some(7) => return self.act(FlipTrack(i)),
                    Some(8) => return self.act(CopyTrack),
                    Some(9) => return self.act(TrackColor),
                    Some(10) => return self.act(TrackUp),
                    Some(11) => return self.act(TrackDown),
                    Some(12) => return self.act(DeleteTrack),
                    Some(1) => return self.act(AddFx),
                    Some(op @ 2..=4) => {
                        let mut ids = vec![];
                        let mut names = vec!["無".into()];
                        for (j, d) in s.tracks.iter().enumerate() {
                            if d.hidden
                                || j == i
                                || op == 2 && j == MAIN
                                || op > 2 && d.kind == Kind::Audio
                                || op == 4 && j == MAIN
                            {
                                continue;
                            }
                            ids.push(j);
                            names.push(d.name.clone());
                        }
                        if let Some(k) = popup(h, &names) {
                            let target = if k == 0 { None } else { Some(ids[k - 1]) };
                            match op {
                                2 => s.tracks[i].key = target,
                                3 => s.tracks[i].output = target,
                                _ => {
                                    if let Some(to) = target {
                                        if let Some(j) = menu(h, &["推桿前", "推桿後"]) {
                                            s.tracks[i].sends.push(SendTo {
                                                to,
                                                pre: j == 0,
                                                db: number(h, "傳送音量（dB）", -12., -90., 12.)?,
                                            })
                                        }
                                    }
                                }
                            }
                        }
                    }
                    Some(5) => {
                        let names = s.tracks[i]
                            .sends
                            .iter()
                            .map(|v| {
                                format!(
                                    "{}  {}  {:.1} dB",
                                    s.tracks[v.to].name,
                                    if v.pre { "推桿前" } else { "推桿後" },
                                    v.db
                                )
                            })
                            .collect::<Vec<_>>();
                        if names.is_empty() {
                            return Err("目前沒有傳送".into());
                        }
                        if let Some(j) = popup(h, &names) {
                            let v = &mut s.tracks[i].sends[j];
                            match menu(h, &["調整音量", "切換推桿前後", "移除傳送"]) {
                                Some(0) => v.db = number(h, "傳送音量", v.db, -90., 12.)?,
                                Some(1) => v.pre ^= true,
                                Some(2) => {
                                    s.tracks[i].sends.remove(j);
                                }
                                _ => {}
                            }
                        }
                    }
                    Some(6) => {
                        if self.active.is_some() {
                            return Err("請先停止播放再凍結".into());
                        }
                        self.deleted_track = None;
                        self.pr.freeze(i)?;
                        self.clear_selection();
                        self.clip = None;
                        return Ok(());
                    }
                    _ => {}
                }
            }
            Auto => {
                let tr = &mut s.tracks[t];
                match menu(
                    h,
                    &[
                        "在游標加入音量點",
                        "移除最近一點",
                        "清除音量曲線",
                        "加入效果參數點",
                        "清除效果參數曲線",
                        "移除最近的效果參數點",
                    ],
                ) {
                    Some(0) => {
                        let v = number(
                            h,
                            "自動化音量（dB）",
                            value(&tr.curve, self.at, tr.db),
                            -90.,
                            12.,
                        )?;
                        Self::write_point(&mut tr.curve, self.mix_position(), v);
                    }
                    Some(1) => {
                        if let Some((i, _)) = tr
                            .curve
                            .iter()
                            .enumerate()
                            .min_by_key(|(_, v)| v.0.abs_diff(self.at))
                        {
                            tr.curve.remove(i);
                        }
                    }
                    Some(2) => tr.curve.clear(),
                    Some(cmd @ 3..=5) => {
                        let labels: Vec<_> = tr
                            .fx
                            .iter()
                            .enumerate()
                            .map(|(i, s)| {
                                format!(
                                    "{}. {}",
                                    i + 1,
                                    match &s.effect {
                                        Effect::Core(id, _) =>
                                            effect_name(&self.theme.effects[*id as usize]),
                                        Effect::Vst(v) => effect_name(&v.name),
                                        _ => "未提供參數",
                                    }
                                )
                            })
                            .collect();
                        if labels.is_empty() {
                            return Err("請先加入效果".into());
                        }
                        let Some(i) = popup(h, &labels) else {
                            return Ok(());
                        };
                        let ins = &mut tr.fx[i];
                        let params: Vec<(u32, String, f32, f32, f32)> = match &ins.effect {
                            Effect::Core(id, values) => fx::params(*id)
                                .into_iter()
                                .enumerate()
                                .map(|(j, (name, min, max, default))| {
                                    (
                                        j as u32,
                                        name,
                                        min,
                                        max,
                                        values.get(j).copied().unwrap_or(default),
                                    )
                                })
                                .collect(),
                            Effect::Vst(v) => v
                                .params
                                .iter()
                                .map(|(id, name, x)| (*id, name.clone(), 0., 1., *x as f32))
                                .collect(),
                            _ => return Err("這個效果沒有可自動化的參數".into()),
                        };
                        let names = params
                            .iter()
                            .map(|(id, name, _, _, _)| {
                                format!(
                                    "{}　{} 點",
                                    name,
                                    ins.automation.get(id).map_or(0, Vec::len)
                                )
                            })
                            .collect::<Vec<_>>();
                        let Some(j) = popup(h, &names) else {
                            return Ok(());
                        };
                        let (id, name, min, max, default) = &params[j];
                        if cmd == 5 {
                            if let Some(points) = ins.automation.get_mut(id) {
                                if let Some((index, _)) = points
                                    .iter()
                                    .enumerate()
                                    .min_by_key(|(_, p)| p.0.abs_diff(self.mix_position()))
                                {
                                    points.remove(index);
                                }
                                if points.is_empty() {
                                    ins.automation.remove(id);
                                }
                            }
                        } else if cmd == 4 {
                            ins.automation.remove(id);
                        } else {
                            let points = ins.automation.entry(*id).or_default();
                            let v = number(
                                h,
                                &format!("{name}　{min} 到 {max}"),
                                value(points, self.at, *default),
                                *min,
                                *max,
                            )?;
                            Self::write_point(points, self.mix_position(), v);
                        }
                    }
                    _ => {}
                }
            }
            LoadVst => {
                if s.tracks[t].frozen.is_some() {
                    return Err("請先解除凍結".into());
                }
                if let Some(path) = choose(h, "*.vst3", false) {
                    self.scan(path, t, None)
                }
                return Ok(());
            }
            AddFx => {
                if s.tracks[t].frozen.is_some() {
                    return Err("請先解除凍結".into());
                }
                let whole = t != MAIN && t != 0 && s.tracks[t].kind == Kind::Audio;
                let mut names = vec![match t {
                    0 => "一鍵伴奏鏈（人聲側鏈）",
                    MAIN => "一鍵母帶鏈",
                    _ => "一鍵翻唱人聲鏈",
                }
                .into()];
                names.extend(self.theme.effects.iter().skip(1).map(|s|{
                    let label=effect_name(s);
                    if suite::installed(s){label.to_owned()}else{format!("{label}　⚠ {}",i18n::tr("尚未安裝"))}
                }));
                let installed=suite::installed(suite::PITCH);
                let pitch=names.len()+usize::from(whole);
                names.push(if installed {effect_name(suite::PITCH).to_owned()}else{format!("{}　尚未安裝",effect_name(suite::PITCH))});
                names.push("側鏈閃避".into());
                names.push("選擇 VST3 檔案…".into());
                if whole {
                    names.insert(0, "一鍵完成整首（含伴奏與主輸出）".into())
                }
                if let Some(j) = popup_disabled(h, &names,(!installed).then_some(pitch)) {
                    if j==pitch {
                        return self.add_pitch(t);
                    }
                    if whole && j == 0 {
                        let Some(preset) = menu(h, &recipes::NAMES) else {
                            return Ok(());
                        };
                        s.whole_recipe(t, preset)?;
                        let warning=suite::upgrade(&mut s,Some(&self.pr.song),&self.root,&self.theme)?;
                        self.commit_mix(s)?;
                        self.status = warning.unwrap_or_else(||"已加入整首效果鏈，保留原有同款效果與側鏈。可按復原。".into());
                        return Ok(());
                    }
                    if j == names.len() - 1 {
                        return self.act(LoadVst);
                    }
                    let j = j - usize::from(whole);
                    let list = if j == 0 {
                        let Some(preset) = menu(h, &recipes::NAMES) else {
                            return Ok(());
                        };
                        let kind = match t {
                            0 => {
                                let choices: Vec<_> = s
                                    .tracks
                                    .iter()
                                    .enumerate()
                                    .filter(|(i, _)| *i != 0 && *i != MAIN)
                                    .map(|(i, tr)| (i, tr.name.clone()))
                                    .collect();
                                let Some(idx) = popup(
                                    h,
                                    &choices
                                        .iter()
                                        .map(|c| format!("由「{}」觸發", c.1))
                                        .collect::<Vec<_>>(),
                                ) else {
                                    return Ok(());
                                };
                                s.tracks[0].key = Some(choices[idx].0);
                                1
                            }
                            MAIN => 2,
                            _ => 0,
                        };
                        recipes::recipe(preset * 3 + kind)
                    } else if j < self.theme.effects.len() {
                        vec![(j as u32, vec![])]
                    } else {
                        s.tracks[t].fx.push(graph::Insert::on(Effect::Duck(0.7)));
                        vec![]
                    };
                    for (id, values) in list {
                        let p = fx::params(id);
                        let mut v = p.iter().map(|x| x.3).collect::<Vec<_>>();
                        for (index, value) in values {
                            let Some(param) = v.get_mut(index) else {
                                return Err("預設與核心參數不符".into());
                            };
                            *param = value.clamp(p[index].1, p[index].2)
                        }
                        s.tracks[t].fx.push(graph::Insert::on(Effect::Core(id, v)))
                    }
                    let warning=suite::upgrade(&mut s,Some(&self.pr.song),&self.root,&self.theme)?;
                    if let Some(note)=warning{self.status=note}
                    if j>0 && j<self.theme.effects.len(){
                        let i=s.tracks[t].fx.len()-1;
                        self.commit_mix(s)?;
                        self.page=i/slot_ui::capacity(self.width);
                        if self.editor.is_none(){self.show_effect(i)?}
                        return Ok(());
                    }
                }
            }
            Fx(i) => return self.show_effect(i),
            KnobNext(count) => self.knob_page = (self.knob_page + 1) % count,
            FxMenu(i) => return self.slot_menu(i),
            Bypass(i) => {
                if let Some(slot) = s.tracks[t].fx.get_mut(i) {
                    slot.bypass ^= true
                }
            }
            Next|Prev => self.page_chain(if a==Next{-1}else{1}),
            _ => {}
        }
        if s != self.pr.song && !matches!(a, New | Open | Undo | Redo | Export) {
            self.commit_mix(s)?
        }
        Ok(())
    }

    pub fn down(&mut self, x: i32, y: i32, shift: bool) -> Res<()> {
        self.drag_point=None;
        self.mouse = (x, y);
        self.clear_hint();
        self.ptr.before.clone_from(&self.edit.selected);
        self.ptr.moved = false;
        let Some(act) = self.hit(x, y) else {
            return Ok(());
        };
        if self.busy.is_some() && !matches!(act, Play | Record) {
            return Ok(());
        }
        if self.active.as_ref().is_some_and(|r| r.recording) && matches!(act, Time | Wave(..)) {
            return Err("錄音中可調整混音，請先停錄再剪輯".into());
        }
        if act != Remove {
            self.header_target = None;
        }
        match act {
            Name(i) => {
                self.act(Name(i))?;
                if i != MAIN {
                    self.drag = Some(Drag::Header(i))
                }
            }
            Fader(i)|Pan(i)|Vol(i)=>self.mix_start(act,i,x,y,shift),
            Knob(i, j) => {
                if let Some(p) = self.knob_value(i, j) {
                    self.drag = Some(Drag::Dial(i, j, p.3))
                }
            }
            Fx(i) if self.ptr.alt=>return self.act(Bypass(i)),
            Fx(i) | Bypass(i) | FxMenu(i) if self.panel.is_none() => {
                self.press_slot(i, act, x, y)
            }
            Wave(t, k) => self.begin_clip(t, k, x, y, shift)?,
            Time => self.begin_blank(x, y, shift),
            _ => return self.act(act),
        }
        Ok(())
    }
    pub fn motion(&mut self, x: i32, y: i32) {
        let Some(d) = self.drag else { return };
        self.drag_point=Some((x,y));
        if !self.ptr.moved && (x - self.mouse.0).abs() < 3 && (y - self.mouse.1).abs() < 3 {
            return;
        }
        self.ptr.moved = true;
        let at = self.pos(x);
        match d {
            Drag::Header(i) => self.move_header(i, y),
            Drag::Box => self.marquee(x, y),
            Drag::Range(a) => {
                self.reverse_selection = at < a;
                self.range = (a != at).then_some((a.min(at), a.max(at)))
            }
            Drag::Dial(i, j, start) => {
                if let Some((_, lo, hi, _, _, _)) = self.knob_value(i, j) {
                    self.knob_set(i, j, start + (self.mouse.1 - y) as f32 * (hi - lo) / 160.)
                }
            }
            Drag::Slot(d) => self.drag_slot(d,x,y),
            Drag::Fader(i) => self.mix_drag(i,x,y),
            Drag::Clip(t, k, origin, mode) => {
                self.drag_clip(t, k, origin, mode, x, y);
                self.preview_mix();
            }
        }
    }
    pub fn up(&mut self, x: i32, y: i32) -> Res<()> {
        self.drag_point=None;
        let d = self.drag.take();
        if let Some(Drag::Dial(i, j, _)) = d {
            if !self.ptr.moved {
                if let Some((name, lo, hi, v, _, unit)) = self.knob_value(i, j) {
                    let val = number(
                        self.hwnd,
                        &format!("{name}　{lo} ～ {hi} {unit}"),
                        v,
                        lo,
                        hi,
                    )?;
                    self.knob_set(i, j, val)
                }
            }
        }
        if let Some(song) = self.preview.take() {
            self.commit_mix(song)?;
            if !matches!(d, Some(Drag::Fader(_) | Drag::Dial(..))) {
                self.clip = None
            }
        }
        if let Some(Drag::Header(i)) = d {
            self.focus(i);
            self.header_target = Some(i);
        }
        // release_clip 會重設 moved，先保留手勢結果，避免拖回原位時開窗。
        let moved = self.ptr.moved;
        self.release_clip(d);
        if let Some(Drag::Slot(slot)) = d {
            return self.drop_slot(slot, x, y, moved);
        }
        Ok(())
    }
}

#[path="project_menu.rs"]
mod project_menu;
pub(crate) use project_menu::menu_hover;

fn glyph(a:Act,stop:bool)->Option<&'static str>{
    Some(match a {
        Play|Record if stop=>"\u{e71a}", Play=>"\u{e768}", Record=>"\u{e7c8}",Home=>"\u{e892}",
        Undo=>"\u{e7a7}",Redo=>"\u{e7a6}", Blade=>"\u{e8c6}", Remove=>"\u{e74d}",
        Loop=>"\u{e8ee}", Marker=>"\u{e7c1}", Fit=>"\u{e9a6}", Settings=>"\u{e713}",
        Export=>"\u{e898}", Import=>"\u{e896}", Zoom(1)=>"\u{e8a3}",Zoom(-1)=>"\u{e71f}",
        _=>return None
    })
}
#[test]
fn toolbar_symbols(){
    assert_eq!(glyph(Record,true),glyph(Play,true));
    for action in [Play,Record,Home,Undo,Redo,Blade,Loop,Marker,Settings,Import,Export]{
        assert_eq!(glyph(action,false).unwrap().chars().count(),1);
    }
}

#[cfg(test)]
#[path="wave_ui_tests.rs"]
mod wave_ui_tests;
#[cfg(test)]
impl App {
    pub(crate) fn test_remove_slot(&mut self,t:usize,i:usize)->Res<()>{self.remove_slot(t,i)}
}
