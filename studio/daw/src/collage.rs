// SPDX-License-Identifier: AGPL-3.0-only
// Cover Cooker 版面及炒鍋圖改編自蘇白的 ScissorSound 系列，CC BY 4.0。
// https://creativecommons.org/licenses/by/4.0/ 原生重排，資料和控制項即時繪製。
use super::*;

pub(super) const fn rgb(c: u32) -> u32 {
    c.swap_bytes() >> 8
}
pub(super) const COCOA: u32 = rgb(0x633B28);
pub(super) const ORANGE: u32 = rgb(0xFFAD78);
pub(super) const PLOT: u32 = rgb(0x1C2023);
pub(super) const GRID: u32 = rgb(0x394045);
pub(super) const AXIS: u32 = rgb(0xC3C9C9);
pub(super) const SKY: u32 = rgb(0xB7DAF4);
pub(super) const SLATE: u32 = rgb(0x272E32);
const TAPE: u32 = rgb(0xE8CB8C);

fn paper(s: &Surface, Box2(x, y, w, h): Box2, tilt: i32, color: u32) {
    let n = (w / 9).max(4);
    let mut edge = Vec::with_capacity((2 * n + 2) as usize);
    for i in 0..=n {
        edge.push((
            x + i * w / n,
            y + tilt * i / n + (i * 37 + i * i * 9) % 5 - 2,
        ))
    }
    for i in (0..=n).rev() {
        edge.push((
            x + i * w / n,
            y + h + tilt * i / n + (i * 31 + i * i * 11) % 7 - 3,
        ))
    }
    s.shape(&edge, color)
}
fn title(s: &mut Surface, x: i32, y: i32, u: i32, th: &Theme) {
    let w = u * 11 / 2;
    for (offset, label, bg, fg) in [
        (0, "COVER", th.panel, th.ink),
        (w, "COOKER", COCOA, th.panel),
    ] {
        let xx = x + offset;
        let width = if offset == 0 { w } else { w + u };
        paper(s, Box2(xx + 3, y + 4, width, u + 17), -3, th.ink);
        paper(s, Box2(xx, y, width, u + 17), -3, bg);
        s.typeface(
            Box2(xx, y - 3, width, u + 18),
            label,
            -u,
            fg,
            true,
            "Arial Black",
        );
    }
}
fn tape(s: &Surface, x: i32, y: i32, w: i32) {
    paper(s, Box2(x, y, w, 19), -14, TAPE);
    for i in (3..w).step_by(6) {
        s.stroke(
            x + i,
            y - 14 * i / w,
            x + i - 2,
            y + 17 - 14 * i / w,
            rgb(0xDCBE80),
        )
    }
}
pub(super) fn key(
    s: &mut Surface,
    hits: &mut Vec<(Box2, Act)>,
    b: Box2,
    a: Act,
    label: &str,
    col: u32,
    fg: u32,
    size: i32,
) {
    let Box2(x, y, w, h) = b;
    s.fill(Box2(x + 2, y + 3, w, h), rgb(0x191815));
    s.fill(b, rgb(0x191815));
    button(
        s,
        hits,
        Box2(x + 2, y + 2, w - 4, h - 4),
        a,
        label,
        col,
        fg,
        -size,
    );
    hits.last_mut().unwrap().0 = b;
}
impl App {
    pub(super) fn cover(&mut self, s: &mut Surface) {
        let (w, h) = (s.w, s.h);
        let th = &self.theme;
        let (ink, panel) = (th.ink, th.panel);
        let scale = (w as f32 / 1280.).min(h as f32 / 800.);
        let p = |a: i32| (a as f32 * scale).round() as i32;
        let (x, y) = ((w - p(1280)) / 2, (h - p(800)) / 2);
        let b = |l: i32, t: i32, bw: i32, bh: i32| Box2(x + p(l), y + p(t), p(bw), p(bh));
        s.fill(Box2(0, 0, w + 1, h + 1), th.paper);
        paper(s, Box2(-4, y + p(123), w + 10, h), p(52), ORANGE);
        for i in 0..(w / 12 + 1) {
            for j in 0..h / 10 {
                let yy = y + p(110) + j * 10 + i / 3;
                if yy < h {
                    s.fill(Box2(i * 12 + (j % 2) * 6, yy, 3, 3), rgb(0xB9754B));
                }
            }
        }
        paper(s, b(64, 318, 1080, 350), p(-77), COCOA);
        paper(s, b(-120, 218, 760, 180), p(124), panel);
        for i in 0..5 {
            s.stroke(0, y + p(244 + 14 * i), x + p(590), y + p(340 + 14 * i), ink);
        }
        for (a, b) in [(22, 295), (74, 316), (518, 391)] {
            s.fill(Box2(x + p(a), y + p(b), p(18), p(9)), ink);
            s.fill(Box2(x + p(a + 15), y + p(b - 34), p(3), p(37)), ink);
        }
        for i in 0..4 {
            let left = x + p(-80 + i * 178);
            s.shape(
                &[
                    (left, y + p(535)),
                    (left + p(90), y + p(506)),
                    (left + p(183), h),
                    (left + p(80), h),
                ],
                panel,
            );
        }
        paper(s, b(583, 353, 648, 116), -p(26), ink);
        paper(s, b(578, 347, 648, 116), -p(26), panel);
        paper(s, b(534, 459, 646, 74), p(4), ink);
        paper(s, b(530, 454, 646, 74), p(4), panel);
        paper(s, b(710, 271, 327, 52), -p(15), ink);
        tape(s, x + p(602), y + p(324), p(126));
        paper(s, b(858, 708, 389, 45), -4, panel);
        s.grain();
        title(s, x + p(31), y + p(33), p(51), th);
        s.hero(x + p(14), y + p(139), p(595));
        s.label(b(710, 255, 327, 62), "翻唱工作站", -p(25), panel, true);
        s.typeface(
            b(590, 325, 585, 138),
            "從一首伴奏開始",
            -p(59),
            ink,
            true,
            "PMingLiU",
        );
        s.label(
            b(543, 453, 622, 75),
            "把伴奏拖進來，再錄一段人聲。",
            -p(26),
            ink,
            true,
        );
        s.label(
            b(860, 706, 384, 45),
            "WAV　/　FLAC　/　MP3",
            -p(22),
            ink,
            true,
        );
        let hits = &mut self.hits;
        if !self.recent.is_empty() {
            key(
                s,
                hits,
                b(721, 33, 162, 47),
                Recent,
                "最近的專案",
                COCOA,
                panel,
                p(18),
            )
        } else {
            s.label(b(665, 33, 222, 47), "最近尚無專案", p(16), th.muted, true);
        }
        key(
            s,
            hits,
            b(668, 564, 419, 91),
            Import,
            "放入伴奏",
            ORANGE,
            ink,
            p(35),
        );
        key(
            s,
            hits,
            b(902, 33, 151, 47),
            OpenSong,
            "開啟舊專案",
            panel,
            ink,
            p(18),
        );
        key(
            s,
            hits,
            b(1073, 33, 161, 47),
            Settings,
            "音訊裝置",
            panel,
            ink,
            p(18),
        );
        key(
            s,
            hits,
            b(666, 705, 166, 46),
            Record,
            "●  先錄人聲",
            th.red,
            panel,
            p(17),
        );
        key(
            s,
            hits,
            b(431, 705, 214, 46),
            Enter,
            "進入編曲畫面",
            ink,
            panel,
            p(17),
        );
        s.fill(Box2(0, h - p(35), w, p(36)), ink);
        s.label(
            Box2(16, h - p(35), w - 32, p(35)),
            &format!("{}   /   蘇白　　　{}", th.series, self.status),
            -p(15),
            panel,
            false,
        );
    }

    pub(super) fn header(&mut self, s: &mut Surface) {
        let th = &self.theme;
        let (w, ink, panel) = (s.w, th.ink, th.panel);
        title(s, 14, 6, 24, th);
        paper(s, Box2(327, 8, w - 552, 34), -2, ink);
        paper(s, Box2(324, 5, w - 552, 34), -2, COCOA);
        s.hero(308, -4, 59);
        s.label(
            Box2(370, 2, 236, 39),
            "翻唱工作站   /   ScissorSound",
            -15,
            panel,
            false,
        );
        s.label(
            Box2(w - 407, 2, 194, 39),
            &format!(
                "{} BPM     補償 {} ms",
                self.pr.song.bpm, self.pr.song.offset_ms
            ),
            14,
            panel,
            true,
        );
        let hits = &mut self.hits;
        key(
            s,
            hits,
            Box2(w - 206, 6, 83, 34),
            Open,
            "專案",
            panel,
            ink,
            15,
        );
        key(
            s,
            hits,
            Box2(w - 110, 6, 97, 34),
            Settings,
            "音訊裝置",
            panel,
            ink,
            15,
        );
        paper(s, Box2(10, 51, w - 22, 48), -2, panel);
        tape(s, 9, 50, 57);
        let playing = self.active.is_some();
        let rec = self.active.as_ref().is_some_and(|a| a.recording);
        key(
            s,
            hits,
            Box2(26, 55, 143, 38),
            Import,
            "放入伴奏",
            ORANGE,
            ink,
            18,
        );
        key(
            s,
            hits,
            Box2(185, 55, 126, 38),
            Record,
            if rec {
                "■ 停止錄音"
            } else {
                "● 錄音"
            },
            th.red,
            panel,
            18,
        );
        key(
            s,
            hits,
            Box2(326, 55, 112, 38),
            Play,
            if playing { "■ 停止" } else { "▶ 播放" },
            ink,
            panel,
            18,
        );
        key(
            s,
            hits,
            Box2(452, 55, 64, 38),
            Home,
            "回起點",
            panel,
            ink,
            15,
        );
        s.label(Box2(538, 51, 171, 48), &stamp(self.at), -25, ink, false);
        s.label(
            Box2(708, 54, 134, 42),
            &format!("/  {}", stamp(self.pr.song.len())),
            16,
            th.muted,
            false,
        );
        key(
            s,
            hits,
            Box2(w - 164, 54, 132, 40),
            Export,
            "匯出",
            COCOA,
            panel,
            19,
        );
    }
    pub(super) fn meters(&self, s: &mut Surface, y: i32) {
        let th = &self.theme;
        let w = s.w;
        let mut peak = 0f32;
        paper(s, Box2(14, y + 2, 135, 28), 1, COCOA);
        s.label(Box2(14, y + 1, 135, 30), "主輸出", -15, th.panel, true);
        let n = (w - 510) / 10;
        for (ch, name) in ["L", "R"].iter().enumerate() {
            let m=&self.mix_ui.main[ch];
            let v=m.db;
            peak = peak.max(v);
            let row = y + 3 + ch as i32 * 14;
            s.label(Box2(154, row - 3, 32, 18), name, -12, th.ink, true);
            let lit = level(v, n);
            let held=level(m.hold,n)-1;
            for j in 0..n {
                let color = if m.clip&&j>=n-2{th.red}else if j==held{th.yellow}else if j >= lit {
                    rgb(0xDCD3C3)
                } else if v > 1. && j >= n - 2 {
                    th.red
                } else if j * 10 > n * 8 {
                    ORANGE
                } else {
                    COCOA
                };
                s.fill(Box2(190 + j * 10, row, 8, 10), color);
            }
        }
        let label = if peak > 0. {
            format!("{:+.1} dBFS", 20. * peak.log10())
        } else {
            "— dBFS".into()
        };
        s.label(
            Box2(w - 316, y, 137, 32),
            &label,
            -17,
            if peak > 1. { th.red } else { COCOA },
            true,
        );
        s.label(
            Box2(w - 174, y, 164, 32),
            "48 kHz   /   立體聲",
            -14,
            th.muted,
            true,
        );
    }
}
pub(super) fn level(v: f32, width: i32) -> i32 {
    (((20. * v.log10() + 60.) / 60.).clamp(0., 1.) * width as f32).round() as i32
}

impl App {
    pub(super) fn overlay(&mut self, s: &mut Surface) {
        let Some(panel) = self.panel else { return };
        let th = &self.theme;
        let (ink, paper) = (th.ink, th.panel);
        s.dim();
        let x = (s.w - 660) / 2;
        let y = (s.h - 441) / 2;
        let hits = &mut self.hits;
        hits.clear();
        hits.push((Box2(0, 0, s.w, s.h), Outside));
        s.fill(Box2(x + 5, y + 6, 660, 441), ink);
        s.fill(Box2(x, y, 660, 441), paper);
        hits.push((Box2(x, y, 660, 441), Idle));
        if let Fx(i) = panel {
            return self.effect_page(s, i, x, y);
        }
        let tr = &self.pr.song.tracks[self.t];
        let (title, subtitle) = match panel {
            Settings => (
                "設定",
                "按灰圈準備，看軌道下方輸入電平　／　混音 48 kHz",
            ),
            Route => ("軌道路由", tr.name.as_str()),
            Export => ("匯出作品", "48 kHz  ／  WAV・FLAC 24 bit  ／  MP3 128–320 kbps"),
            Chain => (
                "一鍵完成整首",
                "人聲效果、伴奏側鏈、主輸出限制器　／　保留既有同款效果與側鏈",
            ),
            _ => return,
        };
        paper_band(s, x, y);
        s.label(Box2(x + 26, y + 12, 450, 51), title, -28, paper, false);
        key(
            s,
            hits,
            Box2(x + 537, y + 19, 98, 34),
            ClosePanel,
            "關閉 Esc",
            paper,
            ink,
            14,
        );
        s.label(Box2(x + 28, y + 82, 613, 33), subtitle, -16, ink, false);
        if panel == Settings {
            key(s,hits,Box2(x+335,y+19,190,34),Configure(20),&format!("語言 / {}",i18n::LANGS[i18n::index()]),th.mint,ink,14);
            let device = |name: &str| {
                if name.is_empty() {
                    "系統預設".to_string()
                } else {
                    name.to_string()
                }
            };
            let o = &self.opts;
            let asio = !o.asio.is_empty();
            for (i, (label, op, detail)) in [
                (
                    "驅動類型",
                    7,
                    if asio { "ASIO".into() } else { "WASAPI".into() },
                ),
                ("輸入裝置", 2, device(if asio { &o.asio } else { &o.input })),
                (
                    "輸出裝置",
                    3,
                    device(if asio { &o.asio } else { &o.output }),
                ),
            ]
            .iter()
            .enumerate()
            {
                let row = y + 112 + i as i32 * 34;
                key(
                    s,
                    hits,
                    Box2(x + 28, row, 120, 29),
                    Configure(*op),
                    label,
                    ORANGE,
                    ink,
                    15,
                );
                s.label(Box2(x + 163, row, 470, 29), detail, -15, ink, false);
            }
            let pair = o.pair.saturating_add(1);
            for (j, (op, detail)) in [
                (
                    4,
                    format!("預設錄音　{}", transport::channel_name(o.channel)),
                ),
                (10, format!("輸出聲道　{}+{}", pair, pair.saturating_add(1))),
                (
                    8,
                    if o.sample_rate == 0 {
                        "取樣率　自動".into()
                    } else {
                        format!("取樣率　{} Hz", o.sample_rate)
                    },
                ),
                (9, format!("緩衝　{} 幀", o.frames())),
                (0, format!("延遲補償　{:+} ms", self.pr.song.offset_ms)),
                (1, format!("速度　{} BPM", self.pr.song.bpm)),
                (
                    6,
                    format!(
                        "輸入監聽　{}",
                        if o.full_monitor {
                            "完整效果"
                        } else {
                            "低延遲"
                        }
                    ),
                ),
            ]
            .iter()
            .enumerate()
            {
                key(
                    s,
                    hits,
                    Box2(
                        x + 28 + 310 * (j as i32 % 2),
                        y + 216 + 39 * (j as i32 / 2),
                        292,
                        33,
                    ),
                    Configure(*op),
                    detail,
                    th.paper,
                    ink,
                    15,
                )
            }
            s.label(
                Box2(x + 338, y + 333, 292, 33),
                "單支麥克風通常選輸入 1",
                -14,
                th.muted,
                true,
            );
            if self.range.is_some() {
                key(
                    s,
                    hits,
                    Box2(x + 28, y + 380, 602, 37),
                    Configure(5),
                    "依選區方向累加校正　／　由原拍點拖向錄下的拍點",
                    th.mint,
                    ink,
                    16,
                );
            } else {
                s.label(
                    Box2(x + 28, y + 377, 605, 42),
                    "量測延遲時，按住 Shift 從原拍點拖向錄下的拍點，再回來校正。",
                    15,
                    th.muted,
                    false,
                );
            }
        } else if panel == Route {
            let name = |i: Option<usize>| {
                i.and_then(|j| self.pr.song.tracks.get(j))
                    .map_or("無", |tr| tr.name.as_str())
            };
            let sends = tr
                .sends
                .iter()
                .map(|v| {
                    format!(
                        "{}  {}  {:+.1} dB",
                        name(Some(v.to)),
                        if v.pre { "推桿前" } else { "推桿後" },
                        v.db
                    )
                })
                .collect::<Vec<_>>()
                .join("、");
            let inputs = self
                .pr
                .song
                .tracks
                .iter()
                .filter(|t| t.output == Some(self.t) || t.sends.iter().any(|v| v.to == self.t))
                .map(|t| t.name.as_str())
                .collect::<Vec<_>>()
                .join("、");
            s.label(
                Box2(x + 27, y + 113, 607, 29),
                &format!(
                    "接收自　{}",
                    if inputs.is_empty() { "本軌" } else { &inputs }
                ),
                14,
                th.muted,
                false,
            );
            for (i, (label, detail, op)) in [
                ("側鏈來源", name(tr.key), 2),
                ("輸出至", name(tr.output), 3),
                (
                    "新增傳送",
                    if sends.is_empty() {
                        "尚無傳送"
                    } else {
                        &sends
                    },
                    4,
                ),
            ]
            .iter()
            .enumerate()
            {
                if self.t == MAIN && i > 0 {
                    continue;
                }
                let row = y + 148 + i as i32 * 61;
                key(
                    s,
                    hits,
                    Box2(x + 27, row, 132, 41),
                    RouteOp(*op),
                    label,
                    [SKY, ORANGE, th.mint][i],
                    ink,
                    15,
                );
                s.label(
                    Box2(x + 183, row, if i == 2 { 300 } else { 436 }, 42),
                    detail,
                    -15,
                    ink,
                    false,
                );
            }
            if self.t != MAIN {
                if !sends.is_empty() {
                    key(
                        s,
                        hits,
                        Box2(x + 488, y + 270, 138, 41),
                        RouteOp(5),
                        "管理傳送",
                        th.paper,
                        ink,
                        15,
                    )
                }
                key(
                    s,
                    hits,
                    Box2(x + 27, y + 342, 216, 44),
                    CreatePath(Kind::Group),
                    "建立群組並接入",
                    th.paper,
                    ink,
                    16,
                );
                key(
                    s,
                    hits,
                    Box2(x + 263, y + 342, 363, 44),
                    CreatePath(Kind::Return),
                    "建立殘響回送　推桿後 −15 dB",
                    th.paper,
                    ink,
                    16,
                );
                s.label(
                    Box2(x + 28, y + 394, 600, 32),
                    "群組接手原輸出。回送則保留原輸出，另外傳送到全濕殘響。",
                    14,
                    th.muted,
                    false,
                );
            } else {
                s.label(
                    Box2(x + 29, y + 222, 591, 49),
                    "主輸出是最後一站，可為支援側鏈的效果指定觸發來源。",
                    16,
                    th.muted,
                    false,
                );
            }
        } else if panel == Export {
            key(s,hits,Box2(x+335,y+19,190,34),Configure(21),&format!("MP3   {} kbps  ▾",self.bitrate),th.mint,ink,14);
            for (i, (name, detail)) in [
                ("YouTube", "目標 −14 LUFS，真峰值優先限制在 −1 dBTP"),
                ("原音量", "不調整整曲響度，超出滿刻度的樣本會截波"),
                ("分軌匯出", "在專案資料夾建立各音軌的 WAV 檔"),
            ]
            .iter()
            .enumerate()
            {
                let row = y + 128 + i as i32 * 94;
                s.fill(Box2(x + 28, row, 602, 1), th.line);
                s.label(Box2(x + 28, row + 9, 380, 32), name, -18, ink, false);
                s.label(Box2(x + 28, row + 43, 345, 30), detail, 14, th.muted, false);
                for j in 0..if i == 2 { 1 } else { 3 } {
                    key(
                        s,
                        hits,
                        Box2(x + 384 + j * 85, row + 22, 78, 43),
                        Render(if j==2{5+i}else{i*2+j as usize}),
                        ["WAV","FLAC","MP3"][j as usize],
                        if i == 0 { ORANGE } else { th.paper },
                        ink,
                        16,
                    )
                }
            }
        } else {
            for (i, name) in recipes::NAMES.iter().enumerate() {
                let row = y + 126 + i as i32 * 85;
                key(
                    s,
                    hits,
                    Box2(x + 27, row, 190, 60),
                    Cook(i),
                    name,
                    [th.mint, ORANGE, SKY][i],
                    ink,
                    19,
                );
                s.label(
                    Box2(x + 242, row, 390, 61),
                    [
                        "輕微低切、平穩音量，保留力度變化",
                        "提亮高頻、壓縮與少量殘響",
                        "先處理噴麥與房間反射，再平衡音量",
                    ][i],
                    -16,
                    ink,
                    false,
                );
            }
            s.label(
                Box2(x + 28, y + 380, 599, 40),
                "點效果名稱調整參數，拖曳可換順序。按「啟用」可旁通單一效果。",
                14,
                th.muted,
                false,
            );
        }
    }
}
fn paper_band(s: &Surface, x: i32, y: i32) {
    paper(s, Box2(x, y, 660, 72), -2, COCOA);
    tape(s, x + 235, y, 107);
}
