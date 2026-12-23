use super::*;
use std::{
    collections::HashMap,
    mem::zeroed,
    ptr::{null, null_mut},
};
use windows_sys::Win32::{
    Foundation::*,
    Graphics::Gdi::*,
    UI::{Controls::Dialogs::*, WindowsAndMessaging::*},
};
#[derive(Clone, Copy, Default)]
pub struct Box2(pub i32, pub i32, pub i32, pub i32);
impl Box2 {
    pub fn hit(&self, x: i32, y: i32) -> bool {
        x >= self.0 && x < self.0 + self.2 && y >= self.1 && y < self.1 + self.3
    }
}
pub struct Theme {
    pub ink: u32,
    pub paper: u32,
    pub panel: u32,
    pub muted: u32,
    pub line: u32,
    pub mint: u32,
    pub yellow: u32,
    pub red: u32,
    pub blue: u32,
    pub series: String,
    pub name: String,
    pub tag: String,
    pub effects: Vec<String>,
}
impl Theme {
    pub fn new() -> Self {
        let theme: serde_json::Value =
            serde_json::from_str(include_str!("../../common/theme.json")).unwrap();
        let local: serde_json::Value = serde_json::from_str(include_str!("../theme.json")).unwrap();
        let c = |s: &str| {
            let rgb = u32::from_str_radix(
                theme["colors"][s].as_str().unwrap().trim_start_matches('#'),
                16,
            )
            .unwrap();
            rgb.swap_bytes() >> 8
        };
        let product = |s: &str| {
            theme["branding"]["products"][s]
                .as_str()
                .unwrap()
                .to_owned()
        };
        Self {
            ink: c("ink"),
            paper: c("paper"),
            panel: c("card"),
            muted: c("muted"),
            line: c("disabled"),
            mint: c("note"),
            yellow: c("yellow"),
            red: c("red"),
            blue: c("focus"),
            series: theme["branding"]["series"].as_str().unwrap().to_string(),
            name: product("daw"),
            tag: local["tag"].as_str().unwrap().into(),
            effects: [
                "test", "ess", "ride", "glue", "push", "click", "room", "eq", "space", "magnet",
            ]
            .iter()
            .map(|&s| {
                if s == "test" {
                    "測試增益".into()
                } else {
                    product(s)
                }
            })
            .collect(),
        }
    }
}
pub struct Surface {
    pub dc: HDC,
    bmp: HBITMAP,
    old: HGDIOBJ,
    bits: *mut u32,
    pub w: i32,
    pub h: i32,
    pub scale: f32,
    width: i32,
    height: i32,
    fonts: HashMap<(i32, &'static str), HFONT>,
}
impl Surface {
    pub unsafe fn new(w: i32, h: i32, scale: f32) -> Res<Self> {
        let mut info: BITMAPINFO = zeroed();
        info.bmiHeader.biSize = std::mem::size_of::<BITMAPINFOHEADER>() as u32;
        info.bmiHeader.biWidth = w;
        info.bmiHeader.biHeight = -h;
        info.bmiHeader.biPlanes = 1;
        info.bmiHeader.biBitCount = 32;
        let dc = CreateCompatibleDC(null_mut());
        let mut bits = null_mut();
        let bmp = CreateDIBSection(dc, &info, DIB_RGB_COLORS, &mut bits, null_mut(), 0);
        if bmp.is_null() {
            DeleteDC(dc);
            return Err("繪圖緩衝區不足".into());
        }
        let old = SelectObject(dc, bmp);
        SetBkMode(dc, TRANSPARENT as i32);
        Ok(Self {
            dc,
            bmp,
            old,
            bits: bits.cast(),
            w: (w as f32 / scale) as i32,
            h: (h as f32 / scale) as i32,
            scale,
            width: w,
            height: h,
            fonts: HashMap::new(),
        })
    }
    pub fn px(&self, x: i32) -> i32 {
        (x as f32 * self.scale).round() as i32
    }
    fn rect(&self, Box2(x, y, w, h): Box2) -> RECT {
        RECT {
            left: self.px(x),
            right: self.px(x + w),
            top: self.px(y),
            bottom: self.px(y + h),
        }
    }
    pub fn fill(&self, b: Box2, color: u32) {
        unsafe {
            let brush = GetStockObject(DC_BRUSH);
            SetDCBrushColor(self.dc, color);
            FillRect(self.dc, &self.rect(b), brush);
        }
    }
    pub fn stroke(&self, x: i32, y: i32, x2: i32, y2: i32, col: u32) {
        unsafe {
            let prev = SelectObject(self.dc, GetStockObject(DC_PEN));
            SetDCPenColor(self.dc, col);
            MoveToEx(self.dc, self.px(x), self.px(y), null_mut());
            LineTo(self.dc, self.px(x2), self.px(y2));
            SelectObject(self.dc, prev);
        }
    }
    pub fn shape(&self, pairs: &[(i32, i32)], col: u32) {
        unsafe {
            let points = pairs
                .iter()
                .map(|&(x, y)| POINT {
                    x: self.px(x),
                    y: self.px(y),
                })
                .collect::<Vec<_>>();
            let brush = SelectObject(self.dc, GetStockObject(DC_BRUSH));
            let pen = SelectObject(self.dc, GetStockObject(NULL_PEN));
            SetDCBrushColor(self.dc, col);
            Polygon(self.dc, points.as_ptr(), points.len() as i32);
            SelectObject(self.dc, brush);
            SelectObject(self.dc, pen);
        }
    }
    pub fn label(&mut self, b: Box2, s: &str, size: i32, color: u32, center: bool) {
        self.typeface(b, s, size, color, center, "Microsoft JhengHei UI")
    }
    pub fn typeface(
        &mut self,
        b: Box2,
        s: &str,
        size: i32,
        color: u32,
        center: bool,
        face: &'static str,
    ) {
        if b.2 <= 0 || b.3 <= 0 {
            return;
        }
        let original=s;
        let text=i18n::tr(s);
        let s=text.as_ref();
        let face=if face=="Microsoft JhengHei UI"{i18n::face()}else{face};
        unsafe {
            let height = self.px(size.abs());
            let font = *self.fonts.entry((size, face)).or_insert_with(|| {
                CreateFontW(
                    -height,
                    0,
                    0,
                    0,
                    if size < 0 { 700 } else { 500 },
                    0,
                    0,
                    0,
                    1,
                    0,
                    0,
                    5,
                    0,
                    wide(face).as_ptr(),
                )
            });
            let old = SelectObject(self.dc, font);
            SetTextColor(self.dc, color);
            let text = wide(s);
            let mut extent=zeroed::<SIZE>();
            GetTextExtentPoint32W(self.dc,text.as_ptr(),text.len() as i32-1,&mut extent);
            if extent.cx>self.px(b.2)&&size.abs()>10 && face!="Segoe MDL2 Assets"{
                SelectObject(self.dc,old);
                let next=(size.abs()*self.px(b.2)/extent.cx).clamp(10,size.abs()-1);
                return self.typeface(b,original,next*size.signum(),color,center,face)
            }
            DrawTextW(
                self.dc,
                text.as_ptr(),
                -1,
                &mut self.rect(b),
                DT_NOPREFIX
                    | DT_END_ELLIPSIS
                    | DT_SINGLELINE
                    | DT_VCENTER
                    | if center { DT_CENTER } else { 0 },
            );
            SelectObject(self.dc, old);
        }
    }
    pub fn blit(&self, dst: HDC) {
        unsafe {
            BitBlt(dst, 0, 0, self.width, self.height, self.dc, 0, 0, SRCCOPY);
        }
    }
    pub fn snapshot(&self, p: &Path) -> Res<()> {
        unsafe {
            GdiFlush();
            let bytes = std::slice::from_raw_parts(
                self.bits.cast::<u8>(),
                (self.width * self.height * 4) as usize,
            );
            let mut result = vec![0u8; 54];
            result[..2].copy_from_slice(b"BM");
            for (i, v) in [
                (2, bytes.len() as i32 + 54),
                (10, 54),
                (14, 40),
                (18, self.width),
                (22, -self.height),
                (26, 0x200001),
            ] {
                result[i..i + 4].copy_from_slice(&v.to_le_bytes())
            }
            result.extend_from_slice(bytes);
            std::fs::write(p, result)?;
            Ok(())
        }
    }
}
impl Drop for Surface {
    fn drop(&mut self) {
        unsafe {
            SelectObject(self.dc, self.old);
            DeleteObject(self.bmp);
            for font in self.fonts.values() {
                DeleteObject(*font);
            }
            DeleteDC(self.dc);
        }
    }
}
pub fn popup(hwnd: HWND, items: &[String]) -> Option<usize> {
    popup_disabled(hwnd,items,None)
}
pub fn popup_disabled(hwnd: HWND, items: &[String], disabled: Option<usize>) -> Option<usize> {
    unsafe {
        let m = CreatePopupMenu();
        for (i, s) in items.iter().enumerate() {
            AppendMenuW(
                m,
                if s == "-" { MF_SEPARATOR } else if disabled==Some(i) { MF_STRING | MF_GRAYED } else { MF_STRING },
                i + 1,
                wide(&i18n::tr(s).replace('&', "&&")).as_ptr(),
            );
        }
        let mut p = zeroed();
        GetCursorPos(&mut p);
        let id = TrackPopupMenu(
            m,
            TPM_RETURNCMD | TPM_RIGHTBUTTON,
            p.x,
            p.y,
            0,
            hwnd,
            null(),
        );
        DestroyMenu(m);
        (id as usize).checked_sub(1)
    }
}
pub fn menu(hwnd: HWND, items: &[&str]) -> Option<usize> {
    popup(
        hwnd,
        &items.iter().map(|&v| v.to_owned()).collect::<Vec<_>>(),
    )
}
pub fn choose(hwnd: HWND, ext: &str, save: bool) -> Option<PathBuf> {
    unsafe {
        let mut buf = [0u16; 32768];
        let mut f: OPENFILENAMEW = zeroed();
        f.lStructSize = std::mem::size_of::<OPENFILENAMEW>() as u32;
        f.hwndOwner = hwnd;
        f.lpstrFile = buf.as_mut_ptr();
        f.nMaxFile = buf.len() as u32;
        let filter = wide(&format!("{ext}\0{ext}\0"));
        f.lpstrFilter = filter.as_ptr();
        let suffix = wide(ext.trim_start_matches("*."));
        f.lpstrDefExt = suffix.as_ptr();
        f.Flags = OFN_EXPLORER
            | OFN_NOCHANGEDIR
            | OFN_PATHMUSTEXIST
            | if save {
                OFN_OVERWRITEPROMPT
            } else {
                OFN_FILEMUSTEXIST
            };
        let ok = if save {
            GetSaveFileNameW(&mut f)
        } else {
            GetOpenFileNameW(&mut f)
        };
        if ok == 0 {
            return None;
        }
        Some(PathBuf::from(String::from_utf16_lossy(
            &buf[..buf.iter().position(|&x| x == 0)?],
        )))
    }
}

pub fn ask(hwnd: HWND, title: &str, default: &str) -> Option<String> {
    unsafe {
        use windows_sys::Win32::UI::{HiDpi::GetDpiForWindow, Input::KeyboardAndMouse::*};
        let mut rc = zeroed();
        GetWindowRect(hwnd, &mut rc);
        let d = GetDpiForWindow(hwnd) as i32;
        let p = |x| x * d / 96;
        let host = CreateWindowExW(
            WS_EX_DLGMODALFRAME,
            wide("STATIC").as_ptr(),
            wide(&i18n::tr(title)).as_ptr(),
            WS_POPUP | WS_CAPTION | WS_SYSMENU,
            rc.left + p(160),
            rc.top + p(140),
            p(434),
            p(157),
            hwnd,
            null_mut(),
            null_mut(),
            null(),
        );
        if host.is_null() {
            return None;
        }
        let edit = CreateWindowExW(
            WS_EX_CLIENTEDGE,
            wide("EDIT").as_ptr(),
            wide(default).as_ptr(),
            WS_CHILD | WS_VISIBLE | ES_AUTOHSCROLL as u32,
            p(18),
            p(16),
            p(385),
            p(33),
            host,
            null_mut(),
            null_mut(),
            null(),
        );
        let btn = CreateWindowExW(
            0,
            wide("BUTTON").as_ptr(),
            wide(&i18n::tr("確定  ↵")).as_ptr(),
            WS_CHILD | WS_VISIBLE,
            p(292),
            p(63),
            p(111),
            p(30),
            host,
            null_mut(),
            null_mut(),
            null(),
        );
        let font = CreateFontW(
            -p(16),
            0,
            0,
            0,
            500,
            0,
            0,
            0,
            1,
            0,
            0,
            5,
            0,
            wide(i18n::face()).as_ptr(),
        );
        for c in [edit, btn] {
            SendMessageW(c, WM_SETFONT, font as usize, 1);
        }
        EnableWindow(hwnd, 0);
        ShowWindow(host, SW_SHOW);
        SetFocus(edit);
        SendMessageW(edit, 0xb1, 0, -1);
        let mut msg = zeroed();
        let mut result = None;
        while IsWindow(host) != 0 && GetMessageW(&mut msg, null_mut(), 0, 0) > 0 {
            if msg.message == WM_KEYDOWN && msg.wParam == 27 {
                break;
            }
            if (msg.message == WM_KEYDOWN && msg.wParam == 13)
                || (msg.hwnd == btn && msg.message == WM_LBUTTONUP)
            {
                let mut b = [0u16; 512];
                let n = GetWindowTextW(edit, b.as_mut_ptr(), 512);
                result = Some(String::from_utf16_lossy(&b[..n as usize]));
                break;
            }
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
        EnableWindow(hwnd, 1);
        DestroyWindow(host);
        DeleteObject(font);
        SetFocus(hwnd);
        result
    }
}
pub fn number(h: HWND, title: &str, value: f32, min: f32, max: f32) -> Res<f32> {
    let Some(s) = ask(h, title, &format!("{value:.3}")) else {
        return Ok(value);
    };
    let v = s.trim().parse::<f32>().map_err(|_| "請輸入數字")?;
    if !v.is_finite() || v < min || v > max {
        return Err(format!("請輸入 {min} 到 {max} 之間的數字").into());
    }
    Ok(v)
}
// 這兩張透明圖皆由蘇白的「用炒鍋拌勻人聲和伴奏」轉出，見 assets/pack_hero.py。
// 每行一列，三碼十六進位長度後接 AARRGGBB，使用與 DIB 相同的位元排列。
struct Sprite {
    size: usize,
    pixels: Vec<u32>,
}
static HERO: std::sync::LazyLock<[Sprite; 2]> = std::sync::LazyLock::new(|| {
    let mut lines = include_str!("../assets/hero.txt").lines();
    [640, 96].map(|size| {
        assert_eq!(lines.next().unwrap().parse::<usize>().unwrap(), size);
        let mut pixels = Vec::with_capacity(size * size);
        for y in 1..=size {
            for run in lines.next().unwrap().as_bytes().chunks_exact(11) {
                let code = std::str::from_utf8(run).unwrap();
                let len = usize::from_str_radix(&code[..3], 16).unwrap();
                let pixel = u32::from_str_radix(&code[3..], 16).unwrap();
                pixels.resize(pixels.len() + len, pixel);
            }
            assert_eq!(pixels.len(), y * size);
        }
        Sprite { size, pixels }
    })
});

impl Surface {
    // GDI 操作先送完，僅借用自有 DIB 的有效像素範圍。
    fn pixels(&mut self) -> &mut [u32] {
        unsafe {
            GdiFlush();
            std::slice::from_raw_parts_mut(self.bits, self.width as usize * self.height as usize)
        }
    }
    pub fn hero(&mut self, x: i32, y: i32, side: i32) {
        let (x, y, n) = (self.px(x), self.px(y), self.px(side));
        if n < 1 {
            return;
        }
        let img = &HERO[usize::from(n <= 138)];
        let (w, h) = (self.width, self.height);
        let buf = self.pixels();
        for j in y.max(0)..(y + n).min(h) {
            let row = ((j - y) as usize * img.size + img.size / 2) / n as usize * img.size;
            for i in x.max(0)..(x + n).min(w) {
                let src =
                    img.pixels[row + ((i - x) as usize * img.size + img.size / 2) / n as usize];
                let alpha = src >> 24;
                if alpha == 0 {
                    continue;
                }
                let out = &mut buf[(j * w + i) as usize];
                let blend = |shift: u32| {
                    (((src >> shift & 255) * alpha + (*out >> shift & 255) * (255 - alpha) + 127)
                        / 255)
                        << shift
                };
                *out = blend(16) | blend(8) | blend(0);
            }
        }
    }
    // 只用於首頁底紙，避免編曲或播放時重算紙紋。
    pub fn grain(&mut self) {
        let mut seed = 1937u32;
        for pixel in self.pixels() {
            seed ^= seed << 13;
            seed ^= seed >> 17;
            seed ^= seed << 5;
            let noise = ((seed >> 27) as i32 - 16) / 2;
            let adjust = |shift: u32| {
                (((*pixel >> shift & 255) as i32 + noise).clamp(0, 255) as u32) << shift
            };
            *pixel = adjust(16) | adjust(8) | adjust(0);
        }
    }
    pub fn dim(&mut self) {
        for p in self.pixels() {
            *p = (*p & 0xfefefe) >> 1;
        }
    }
}

// 僅供顯示。序列化、VST3 識別碼和外掛搜尋仍使用原值。
pub fn effect_name(name:&str)->&str {
    static NAMES:std::sync::OnceLock<HashMap<String,String>>=std::sync::OnceLock::new();
    NAMES.get_or_init(||{
        let base:serde_json::Value=serde_json::from_str(include_str!("../../common/theme.json")).unwrap();
        let config:serde_json::Value=serde_json::from_str(include_str!("../theme.json")).unwrap();
        config["roles"].as_object().unwrap().iter().map(|(id,role)|{
            let raw=base["branding"]["products"][id].as_str().unwrap();
            (raw.to_owned(),format!("{raw} ({})",role.as_str().unwrap()))
        }).collect()
    }).get(name).map_or(name,String::as_str)
}
#[test]
fn effect_titles(){
    let th=Theme::new();
    assert_eq!(th.effects.len(),10);
    assert_eq!(effect_name(&th.effects[9]),"Pitch Magnet (Live Pitch)");
    for name in &th.effects[1..]{assert!(!name.contains('('));let title=effect_name(name);assert!(title.ends_with(')'));assert_eq!(title,effect_name(title))}
    assert_eq!(effect_name("Pitch Rescuer"),"Pitch Rescuer (Pitch)");
    assert_eq!(effect_name("Third party"),"Third party");
}
