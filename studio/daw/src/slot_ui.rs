//! 效果鏈的拖曳只預覽位置，放開時移動一次完整插槽。
use super::*;
use std::time::{Duration, Instant};

pub(super) const START: i32 = 426;
pub(super) const STEP: i32 = 178;
pub(super) fn capacity(width: i32) -> usize {
    ((width - 490) / STEP).max(1) as usize
}
pub(super) const DEFERRED: &str = "Pitch 視窗開啟中，效果鏈與路由變更將於下次播放生效。";

#[derive(Clone, Copy)]
pub struct Gesture {
    track: usize,
    from: usize,
    click: Act,
    x: i32,
    y: i32,
    page_at: Option<(usize, Instant)>,
}

impl App {
    pub(super) fn press_slot(&mut self, from: usize, click: Act, x: i32, y: i32) {
        self.drag = Some(Drag::Slot(Gesture {
            track: self.t,
            from,
            click,
            x,
            y,
            page_at: None,
        }));
    }
    // 回傳移除來源「之前」的插入縫。卡片內沿用拖到目標位置的操作，
    // 卡片間的留白則精確對應兩張卡之間，包含頁首頁尾。
    fn insertion(&self, d: Gesture) -> Option<usize> {
        if self.t != d.track
            || !(self.height - FOOT - 12..=self.height - FOOT + 56).contains(&d.y)
            || !(START - 22..self.width).contains(&d.x)
        {
            return None;
        }
        let cap = capacity(self.width);
        let first = self.page * cap;
        let end = (first + cap).min(self.pr.song.tracks.get(d.track)?.fx.len());
        if first >= end {
            return None;
        }
        let x = (d.x - START).max(0);
        let slot = first + (x / STEP) as usize;
        let offset = x % STEP;
        let after = offset >= STEP - 5 || (d.x >= START && slot > d.from);
        Some((slot + usize::from(after)).min(end))
    }
    pub(super) fn drag_slot(&mut self, mut d: Gesture, x: i32, y: i32) {
        d.x = x;
        d.y = y;
        let cap = capacity(self.width);
        let page = if self.insertion(d).is_none() {
            None
        } else if x < START && self.page > 0 {
            Some(self.page - 1)
        } else if x >= self.width - 55
            && (self.page + 1) * cap < self.pr.song.tracks[d.track].fx.len()
        {
            Some(self.page + 1)
        } else {
            None
        };
        if d.page_at.map(|p| p.0) != page {
            d.page_at = page.map(|p| (p, Instant::now()))
        }
        self.drag = Some(Drag::Slot(d));
    }
    pub(super) fn turn_slot_page(&mut self) -> bool {
        let Some(Drag::Slot(mut d)) = self.drag else {
            return false;
        };
        let Some((page, started)) = d.page_at else {
            return false;
        };
        if started.elapsed() < Duration::from_millis(480) {
            return false;
        }
        self.page = page;
        d.page_at = None;
        self.drag_slot(d, d.x, d.y);
        true
    }
    pub(super) fn slot_marker(&self, s: &Surface) -> Option<&'static str> {
        let Some(Drag::Slot(d)) = self.drag.filter(|_| self.ptr.moved) else {
            return None;
        };
        let top = self.height - FOOT;
        let cap = capacity(self.width);
        let start = self.page * cap;
        if (start..start + cap).contains(&d.from) {
            let left = START + (d.from - start) as i32 * STEP;
            s.fill(Box2(left, top + 40, STEP - 5, 3), self.theme.ink);
        }
        let Some(at) = self.insertion(d) else {
            return Some("已移出效果鏈，放開即可取消。");
        };
        let x = START + STEP * (at - start) as i32 - 3;
        s.fill(Box2(x - 3, top + 2, 6, 41), self.theme.ink);
        s.fill(Box2(x - 2, top + 2, 4, 41), self.theme.yellow);
        s.shape(&[(x - 8, top), (x + 8, top), (x, top + 9)], self.theme.red);
        s.shape(
            &[(x - 8, top + 45), (x + 8, top + 45), (x, top + 36)],
            self.theme.red,
        );
        Some(if self.pr.song.tracks[d.track].fx.len() > cap {
            "放開以插入效果，停在左側邊界或「下頁」可換頁。"
        } else {
            "放開以插入效果，按 Esc 取消。"
        })
    }
    pub(super) fn drop_slot(&mut self, mut d: Gesture, x: i32, y: i32, moved: bool) -> Res<()> {
        if self.t != d.track {
            return Ok(());
        }
        if !moved && self.hit(x, y) == Some(d.click) {
            return self.act(d.click);
        }
        d.x = x;
        d.y = y;
        if let Some(at) = self.insertion(d) {
            let to = at - usize::from(at > d.from);
            self.move_slot(d.from, to)?;
        }
        Ok(())
    }
    pub fn page_chain(&mut self, dir: i32) {
        let last = self.pr.song.tracks[self.t].fx.len().saturating_sub(1) / capacity(self.width);
        self.page = (self.page as i32 - dir).clamp(0, last as i32) as usize
    }
    pub(super) fn duplicate_slot(&mut self, i: usize) -> Res<()> {
        let mut song = self.pr.song.clone();
        let fx = &mut song.tracks[self.t].fx;
        let mut copy = fx[i].clone();
        copy.editor_id = 0;
        fx.insert(i + 1, copy);
        self.commit_mix(song)?;
        self.page = (i + 1) / capacity(self.width);
        Ok(())
    }
    pub(super) fn slot_labels(&self, i: usize) -> [&'static str; 7] {
        [
            "開啟",
            if self.pr.song.tracks[self.t].fx[i].bypass {
                "啟用"
            } else {
                "旁通"
            },
            "前移一格",
            "後移一格",
            "複製到後方",
            "數值清單",
            "移除效果",
        ]
    }
    pub fn slot_menu(&mut self, i: usize) -> Res<()> {
        if self.drag.is_some() || self.busy.is_some() || !self.entered() {
            return Ok(());
        }
        self.flush_editor()?;
        let chain = &self.pr.song.tracks[self.t].fx;
        let Some(slot) = chain.get(i) else {
            return Ok(());
        };
        let vst = matches!(slot.effect, Effect::Vst(_));
        let scale = if vst { 100. } else { 1. };
        let mut params = vec![];
        while let Some((name, _, _, v, _, unit)) = self.knob_value(i, params.len()) {
            params.push(format!(
                "{name}  {:.2} {}",
                v * scale,
                if vst { "%" } else { &unit }
            ));
        }
        let selected = unsafe {
            let menu = CreatePopupMenu();
            let sub = CreatePopupMenu();
            for (j, p) in params.iter().enumerate() {
                AppendMenuW(
                    sub,
                    MF_STRING,
                    100 + j,
                    wide(&p.replace('&', "&&")).as_ptr(),
                );
            }
            if vst {
                AppendMenuW(sub, MF_STRING, 9, wide(&i18n::tr("重新指定檔案…")).as_ptr());
            }
            for (j, key) in self.slot_labels(i).iter().enumerate() {
                let disabled = (j == 2 && i == 0)
                    || (j == 3 && i + 1 == chain.len())
                    || (j == 5 && !vst && params.is_empty());
                let flags = if j == 5 { MF_POPUP } else { MF_STRING }
                    | if disabled { MF_GRAYED } else { 0 };
                AppendMenuW(
                    menu,
                    flags,
                    if j == 5 { sub as usize } else { j + 1 },
                    wide(&i18n::tr(key)).as_ptr(),
                );
            }
            let mut p = std::mem::zeroed();
            GetCursorPos(&mut p);
            let id = TrackPopupMenu(
                menu,
                TPM_RETURNCMD | TPM_RIGHTBUTTON,
                p.x,
                p.y,
                0,
                self.hwnd,
                std::ptr::null(),
            );
            DestroyMenu(menu);
            id as usize
        };
        match selected {
            1 if !vst || matches!(&slot.effect,Effect::Vst(v) if vst::available(v)) => {
                self.show_effect(i)
            }
            2 => self.act(Bypass(i)),
            3 if i > 0 => self.move_slot(i, i - 1),
            4 if i + 1 < chain.len() => self.move_slot(i, i + 1),
            5 => self.duplicate_slot(i),
            7 => self.remove_slot(self.t, i),
            1 | 9 => {
                if let Effect::Vst(v) = &slot.effect {
                    if let Some(path) = choose(self.hwnd, "*.vst3", false) {
                        self.scan(path, self.t, Some(v.uid.clone()))
                    }
                }
                Ok(())
            }
            k if k >= 100 => {
                let j = k - 100;
                if let Some((name, lo, hi, v, _, _)) = self.knob_value(i, j) {
                    let new = number(self.hwnd, &name, v * scale, lo * scale, hi * scale)? / scale;
                    self.knob_set(i, j, new);
                    if let Some(song) = self.preview.take() {
                        self.commit_mix(song)?
                    }
                    let slot = &self.pr.song.tracks[self.t].fx[i];
                    if let (Some(e), Effect::Vst(v)) = (&mut self.editor, &slot.effect) {
                        if e.id == slot.editor_id {
                            e.sync(v)?
                        }
                    }
                }
                Ok(())
            }
            _ => Ok(()),
        }
    }
    fn move_slot(&mut self, from: usize, to: usize) -> Res<()> {
        let n = self.pr.song.tracks[self.t].fx.len();
        if from == to || from >= n || to >= n {
            return Ok(());
        }
        let mut next = self.pr.song.clone();
        let chain = &mut next.tracks[self.t].fx;
        let slot = chain.remove(from);
        chain.insert(to, slot);
        self.commit_mix(next)?;
        self.page = to / capacity(self.width);
        self.status = if self.active.is_some() && vst::pitch_open(&self.pr.song) {
            DEFERRED
        } else {
            "效果順序已更新，可按 Ctrl+Z 復原。"
        }
        .into();
        Ok(())
    }
}
