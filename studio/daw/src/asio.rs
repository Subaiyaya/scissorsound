//! Windows x64 的 IASIO 介面。驅動在獨立程序工作，與主程序各用一條單寫單讀佇列。
//! 自行宣告公開 ABI，沒有連結或散布 Steinberg SDK。
use super::*;
use std::{
    ffi::c_void,
    mem::{size_of, zeroed},
    os::windows::process::CommandExt,
    process::{Child, Command},
    ptr::{null, null_mut},
    sync::{atomic::AtomicU32, OnceLock},
};
use windows_sys::Win32::{Foundation::*, System::Memory::*, UI::WindowsAndMessaging::*};

#[link(name = "advapi32")]
extern "system" {
    fn RegOpenKeyExW(
        key: isize,
        path: *const u16,
        options: u32,
        access: u32,
        out: *mut isize,
    ) -> i32;
    fn RegEnumKeyW(key: isize, index: u32, name: *mut u16, len: u32) -> i32;
    fn RegGetValueW(
        key: isize,
        sub: *const u16,
        name: *const u16,
        flags: u32,
        kind: *mut u32,
        data: *mut c_void,
        size: *mut u32,
    ) -> i32;
    fn RegCloseKey(key: isize) -> i32;
}
fn registry() -> Vec<(String, String)> {
    let mut list = vec![];
    unsafe {
        let mut key = 0;
        if RegOpenKeyExW(
            -2147483646,
            wide("SOFTWARE\\ASIO").as_ptr(),
            0,
            0x20019,
            &mut key,
        ) != 0
        {
            return list;
        }
        let mut name = [0u16; 256];
        let mut id = [0u16; 64];
        for index in 0..1024 {
            if RegEnumKeyW(key, index, name.as_mut_ptr(), 256) != 0 {
                break;
            }
            let mut len = 128;
            if RegGetValueW(
                key,
                name.as_ptr(),
                wide("CLSID").as_ptr(),
                2,
                null_mut(),
                id.as_mut_ptr().cast(),
                &mut len,
            ) == 0
            {
                let string = |v: &[u16]| {
                    String::from_utf16_lossy(v.split(|v| *v == 0).next().unwrap_or_default())
                };
                list.push((string(&name), string(&id)));
            }
        }
        RegCloseKey(key);
    }
    list
}
pub fn drivers() -> Vec<String> {
    registry().into_iter().map(|v| v.0).collect()
}

const SIZE: usize = 16384;
#[repr(C)]
struct Ring {
    r: AtomicUsize,
    w: AtomicUsize,
    data: [[AtomicU32; 2]; SIZE],
}
impl Ring {
    fn available(&self) -> usize {
        self.w.load(Acquire).wrapping_sub(self.r.load(Acquire))
    }
    fn push(&self, v: Frame) -> bool {
        let w = self.w.load(Relaxed);
        if w.wrapping_sub(self.r.load(Acquire)) >= SIZE {
            return false;
        }
        let f = &self.data[w % SIZE];
        f[0].store(v[0].to_bits(), Relaxed);
        f[1].store(v[1].to_bits(), Relaxed);
        self.w.store(w.wrapping_add(1), Release);
        true
    }
    fn pop(&self) -> Option<Frame> {
        let r = self.r.load(Relaxed);
        if self.w.load(Acquire) == r {
            return None;
        }
        let f = &self.data[r % SIZE];
        let v = [
            f32::from_bits(f[0].load(Relaxed)),
            f32::from_bits(f[1].load(Relaxed)),
        ];
        self.r.store(r.wrapping_add(1), Release);
        Some(v)
    }
}
#[repr(C)]
struct Shared {
    input: Ring,
    output: Ring,
    discard_to:AtomicUsize,
    played:[AtomicU32;2],
    rate: AtomicUsize,
    frames: AtomicUsize,
    beat: AtomicUsize,
    lost: AtomicUsize,
    start: AtomicBool,
    stop: AtomicBool,
    error: AtomicUsize,
    started: AtomicBool,
}
struct Map(HANDLE, MEMORY_MAPPED_VIEW_ADDRESS);
impl Map {
    fn open(name: &str, create: bool) -> Res<Self> {
        let n = wide(name);
        unsafe {
            let h = if create {
                CreateFileMappingW(
                    INVALID_HANDLE_VALUE,
                    null(),
                    PAGE_READWRITE,
                    0,
                    size_of::<Shared>() as u32,
                    n.as_ptr(),
                )
            } else {
                OpenFileMappingW(FILE_MAP_ALL_ACCESS, 0, n.as_ptr())
            };
            if h.is_null() {
                return Err(std::io::Error::last_os_error().into());
            }
            let addr = MapViewOfFile(h, FILE_MAP_ALL_ACCESS, 0, 0, size_of::<Shared>());
            if addr.Value.is_null() {
                CloseHandle(h);
                return Err("ASIO 共用緩衝建立失敗".into());
            }
            Ok(Self(h, addr))
        }
    }
    fn data(&self) -> &Shared {
        unsafe { &*self.1.Value.cast::<Shared>() }
    }
}
impl Drop for Map {
    fn drop(&mut self) {
        unsafe {
            UnmapViewOfFile(self.1);
            CloseHandle(self.0);
        }
    }
}

const BUSY: &str =
    "裝置正被其他程式使用或 ASIO 驅動無法啟動。請先關閉 Ableton 的音訊，或改用 WASAPI。";
fn error(code: usize) -> &'static str {
    match code {
        2 => "ASIO 不支援這個取樣率，請選自動或在介面控制台調整。",
        3 => "ASIO 聲道不存在。請改用輸入 1、輸出 1+2。",
        4 => "ASIO 緩衝不符，請在介面控制台設定相同幀數，或改用 WASAPI。",
        5 => "此 ASIO 樣本格式不支援，請改用 WASAPI。",
        6 => "ASIO 驅動要求重設，請重新按準備或錄音。",
        _ => BUSY,
    }
}
pub(super) struct Client {
    child: Child,
    map: Map,
    input: Option<Input>,
    output: Option<Output>,
    last: usize,
}
impl Client {
    pub fn open(o: &Options, input: Option<Input>, output: Option<Output>) -> Res<Self> {
        let name = format!("Local\\Cook-{}-{}", std::process::id(), media::id());
        let map = Map::open(&name, true)?;
        let child = Command::new(std::env::current_exe()?)
            .arg("--asio-host")
            .arg(&name)
            .env(
                "COOK_AUDIO",
                serde_json::to_string(&(o, input.is_some(), output.is_some(), std::process::id()))?,
            )
            .creation_flags(0x08000000)
            .spawn()?;
        let mut c = Self {
            child,
            map,
            input,
            output,
            last: 0,
        };
        c.wait(false)?;
        if let Some(i) = &c.input {
            i.meter.rate.store(c.rate(), Relaxed)
        }
        Ok(c)
    }
    pub fn rate(&self) -> usize {
        self.map.data().rate.load(Acquire)
    }
    pub fn frames(&self) -> usize {
        self.map.data().frames.load(Acquire)
    }
    fn wait(&mut self, start: bool) -> Res<()> {
        let when = Instant::now();
        loop {
            let s = self.map.data();
            let code = s.error.load(Acquire);
            if code != 0 {
                return Err(error(code).into());
            }
            if if start {
                s.started.load(Acquire)
            } else {
                self.rate() != 0
            } {
                return Ok(());
            }
            if self.child.try_wait()?.is_some() || when.elapsed() > Duration::from_secs(4) {
                return Err(BUSY.into());
            }
            thread::sleep(Duration::from_millis(2))
        }
    }
    pub fn play(&mut self) -> Res<()> {
        self.pump();
        self.map.data().start.store(true, Release);
        self.wait(true)
    }
    pub fn discard_pending(&mut self){
        let s=self.map.data();
        let w=s.output.w.load(Acquire);
        s.discard_to.store(w.wrapping_add(1),Release);
        if let Some(o)=&mut self.output{
            o.last=[0,1].map(|k|f32::from_bits(s.played[k].load(Relaxed)));
            o.fade_len=s.rate.load(Acquire)/200;
        }
    }
    pub fn pump(&mut self) -> usize {
        let s = self.map.data();
        let fail = s.error.load(Acquire) != 0 || self.child.try_wait().ok().flatten().is_some();
        let beat = s.beat.load(Acquire);
        if let Some(i) = &mut self.input {
            let mut peak = 0f32;
            let mut count = 0;
            while let Some(v) = s.input.pop() {
                peak = peak.max(v[0].abs()).max(v[1].abs());
                count += 1;
                if let Some(mic) = &mut i.mic {
                    if mic.push(v).is_err() {
                        i.failed.store(true, Release);
                        break;
                    }
                }
            }
            i.meter.update(peak, count);
            if fail {
                i.failed.store(true, Release)
            }
            i.beat.store(beat, Relaxed)
        }
        if let Some(o) = &mut self.output {
            if fail {
                o.failed.store(true, Release)
            }
            while s.output.available() < SIZE {
                if let Some(v) = o.read() {
                    s.output.push(v);
                } else {
                    break;
                }
            }
            o.beat.store(beat, Relaxed);
            let lost = s.lost.load(Relaxed);
            if !o.ending.load(Relaxed) {
                o.errors.fetch_add(lost.wrapping_sub(self.last), Relaxed);
            }
            self.last = lost;
        }
        s.output.available()
    }
}
impl Drop for Client {
    fn drop(&mut self) {
        self.map.data().stop.store(true, Release);
        let start = Instant::now();
        while self.child.try_wait().is_ok_and(|s| s.is_none()) {
            if start.elapsed() > Duration::from_millis(500) {
                let _ = self.child.kill();
                let _ = self.child.wait();
                break;
            }
            thread::sleep(Duration::from_millis(3))
        }
    }
}

type Obj = *mut c_void;
#[link(name = "ole32")]
extern "system" {
    fn CoInitializeEx(p: Obj, mode: u32) -> i32;
    fn CoUninitialize();
    fn CLSIDFromString(s: *const u16, id: *mut u128) -> i32;
    fn CoCreateInstance(
        cls: *const u128,
        outer: Obj,
        context: u32,
        iid: *const u128,
        out: *mut Obj,
    ) -> i32;
}
#[repr(C)]
struct Buffer {
    input: i32,
    index: i32,
    addr: [*mut u8; 2],
}
#[repr(C)]
struct Channel {
    index: i32,
    input: i32,
    active: i32,
    group: i32,
    format: i32,
    name: [u8; 32],
}
#[repr(C)]
struct Callbacks {
    swap: extern "system" fn(i32, i32),
    rate: extern "system" fn(f64),
    message: extern "system" fn(i32, i32, Obj, Obj) -> i32,
    time: extern "system" fn(Obj, i32, i32) -> Obj,
}
// Windows x64 的 COM 與 IASIO 皆使用相同的呼叫慣例。未使用的方法僅保留位置。
#[repr(C)]
struct Table {
    unknown: [usize; 2],
    release: unsafe extern "system" fn(Obj) -> u32,
    init: unsafe extern "system" fn(Obj, HWND) -> i32,
    identity: [usize; 3],
    start: unsafe extern "system" fn(Obj) -> i32,
    stop: unsafe extern "system" fn(Obj) -> i32,
    channels: unsafe extern "system" fn(Obj, *mut i32, *mut i32) -> i32,
    latency: usize,
    sizes: unsafe extern "system" fn(Obj, *mut i32, *mut i32, *mut i32, *mut i32) -> i32,
    can_rate: unsafe extern "system" fn(Obj, f64) -> i32,
    rate: unsafe extern "system" fn(Obj, *mut f64) -> i32,
    set_rate: unsafe extern "system" fn(Obj, f64) -> i32,
    clocks: [usize; 3],
    info: unsafe extern "system" fn(Obj, *mut Channel) -> i32,
    create: unsafe extern "system" fn(Obj, *mut Buffer, i32, i32, *const Callbacks) -> i32,
    dispose: unsafe extern "system" fn(Obj) -> i32,
    other: [usize; 2],
    ready: unsafe extern "system" fn(Obj) -> i32,
}
struct Server {
    shared: usize,
    driver: usize,
    frames: usize,
    ins: usize,
    outs: usize,
    addr: [[usize; 2]; 4],
    format: [i32; 4],
    ready: bool,
}
static HOST: OnceLock<Server> = OnceLock::new();
impl Server {
    fn shared(&self) -> &Shared {
        unsafe { &*(self.shared as *const Shared) }
    }
}
fn bits(fmt: i32) -> u32 {
    match fmt {
        16 | 24 => 16,
        25 => 18,
        26 => 20,
        17 | 27 => 24,
        _ => 32,
    }
}
unsafe fn read(p: *const u8, fmt: i32, j: usize) -> f32 {
    let scale = (1u32 << (bits(fmt) - 1)) as f32;
    let v = match fmt {
        16 => p.cast::<i16>().add(j).read_unaligned() as f32 / scale,
        17 => {
            let q = p.add(j * 3);
            i32::from_le_bytes([0, *q, *q.add(1), *q.add(2)]) as f32 / 2147483648.
        }
        19 => p.cast::<f32>().add(j).read_unaligned(),
        20 => p.cast::<f64>().add(j).read_unaligned() as f32,
        _ => p.cast::<i32>().add(j).read_unaligned() as f32 / scale,
    };
    if v.is_finite() {
        v
    } else {
        0.
    }
}
unsafe fn write(p: *mut u8, fmt: i32, j: usize, v: f32) {
    let v = if v.is_finite() { v.clamp(-1., 1.) } else { 0. };
    let scale = (1u32 << (bits(fmt) - 1)) as f64;
    let n = (v as f64 * scale).round().clamp(-scale, scale - 1.) as i32;
    match fmt {
        16 => p.cast::<i16>().add(j).write_unaligned(n as i16),
        17 => std::ptr::copy_nonoverlapping(n.to_le_bytes().as_ptr(), p.add(j * 3), 3),
        19 => p.cast::<f32>().add(j).write_unaligned(v),
        20 => p.cast::<f64>().add(j).write_unaligned(v as f64),
        _ => p.cast::<i32>().add(j).write_unaligned(n),
    }
}
extern "system" fn swap(b: i32, _: i32) {
    let Some(h) = HOST.get() else { return };
    if !(0..=1).contains(&b) {
        return;
    }
    let s = h.shared();
    let ptr = |k: usize| h.addr[k][b as usize] as *mut u8;
    let mut lost = 0;
    if let Some(w)=s.discard_to.swap(0,AcqRel).checked_sub(1){
        let r=s.output.r.load(Relaxed);
        if w.wrapping_sub(r)<=SIZE{s.output.r.store(w,Release)}
    }
    for j in 0..h.frames {
        unsafe {
            if h.ins > 0 {
                let l = read(ptr(0), h.format[0], j);
                let r = if h.ins == 2 {
                    read(ptr(1), h.format[1], j)
                } else {
                    l
                };
                if !s.input.push([l, r]) {
                    s.error.store(6, Release)
                }
            }
            if h.outs > 0 {
                let v = s.output.pop().unwrap_or_else(|| {
                    lost += 1;
                    [0.; 2]
                });
                for k in 0..2{s.played[k].store(v[k].to_bits(),Relaxed);}
                for k in 0..h.outs {
                    write(
                        ptr(h.ins + k),
                        h.format[h.ins + k],
                        j,
                        if h.outs == 1 {
                            (v[0] + v[1]) * 0.5
                        } else {
                            v[k]
                        },
                    );
                }
            }
        }
    }
    s.lost.fetch_add(lost, Relaxed);
    s.beat.fetch_add(1, Release);
    if h.ready {
        unsafe {
            let obj = h.driver as Obj;
            ((**(obj as *const *const Table)).ready)(obj);
        }
    }
}
extern "system" fn time(p: Obj, b: i32, d: i32) -> Obj {
    swap(b, d);
    p
}
extern "system" fn changed(rate: f64) {
    if let Some(h) = HOST.get() {
        if rate as usize != h.shared().rate.load(Acquire) {
            h.shared().error.store(6, Release)
        }
    }
}
extern "system" fn message(m: i32, v: i32, _: Obj, _: Obj) -> i32 {
    match m {
        1 => matches!(v, 2 | 3 | 5) as i32,
        2 => 2,
        3 | 5 => {
            if let Some(h) = HOST.get() {
                h.shared().error.store(6, Release)
            }
            1
        }
        _ => 0,
    }
}
static CB: Callbacks = Callbacks {
    swap,
    rate: changed,
    message,
    time,
};

unsafe fn run_driver(
    s: &Shared,
    o: &Options,
    input: bool,
    output: bool,
    parent: HANDLE,
    obj: Obj,
) -> Result<(), usize> {
    let api = &**(obj as *const *const Table);
    if (api.init)(obj, GetDesktopWindow()) == 0 {
        return Err(1);
    }
    let (mut ni, mut no) = (0, 0);
    if (api.channels)(obj, &mut ni, &mut no) != 0 {
        return Err(1);
    }
    let mut rate = 0.;
    if (api.rate)(obj, &mut rate) != 0 {
        return Err(1);
    }
    if o.sample_rate != 0 && rate != o.sample_rate as f64 {
        let wanted = o.sample_rate as f64;
        if (api.can_rate)(obj, wanted) != 0
            || (api.set_rate)(obj, wanted) != 0
            || (api.rate)(obj, &mut rate) != 0
            || rate != wanted
        {
            return Err(2);
        }
    }
    if !matches!(rate as usize, 44100 | 48000 | 88200 | 96000) {
        return Err(2);
    }
    let (mut min, mut max, mut pref, mut step) = (0, 0, 0, 0);
    if (api.sizes)(obj, &mut min, &mut max, &mut pref, &mut step) != 0 {
        return Err(1);
    }
    let requested = o.frames() as i32;
    let frames = if (min..=max).contains(&requested)
        && (step < 0 || requested == pref || (step > 0 && (requested - min) % step == 0))
    {
        requested
    } else {
        pref
    };
    if !(1..=4096).contains(&frames) {
        return Err(4);
    }
    let ins = if !input {
        0
    } else if o.channel == 2 {
        2
    } else {
        1
    };
    let first = usize::from(o.channel == 1);
    let outs = if !output {
        0
    } else if no == 1 {
        1
    } else {
        2
    };
    if o.channel > 2
        || ni < 0
        || no < 0
        || (input && first + ins > ni as usize)
        || (output && o.pair.saturating_add(outs) > no as usize)
    {
        return Err(3);
    }
    let mut buffers: [Buffer; 4] = zeroed();
    let mut host = Server {
        shared: s as *const Shared as usize,
        driver: obj as usize,
        frames: frames as usize,
        ins,
        outs,
        addr: [[0; 2]; 4],
        format: [0; 4],
        ready: output && (api.ready)(obj) == 0,
    };
    for (k, b) in buffers.iter_mut().take(ins + outs).enumerate() {
        b.input = (k < ins) as i32;
        b.index = if k < ins { first + k } else { o.pair + k - ins } as i32;
        let mut info: Channel = zeroed();
        info.input = b.input;
        info.index = b.index;
        if (api.info)(obj, &mut info) != 0 {
            return Err(3);
        }
        if !matches!(info.format,16..=20|24..=27) {
            return Err(5);
        }
        host.format[k] = info.format;
    }
    if (api.create)(obj, buffers.as_mut_ptr(), (ins + outs) as i32, frames, &CB) != 0 {
        return Err(if frames != pref { 4 } else { 1 });
    }
    let run = (|| {
        for (k, b) in buffers.iter().take(ins + outs).enumerate() {
            for j in 0..2 {
                if b.addr[j].is_null() {
                    return Err(1);
                }
                host.addr[k][j] = b.addr[j] as usize;
                if k >= ins {
                    for n in 0..frames {
                        write(b.addr[j], host.format[k], n as usize, 0.)
                    }
                }
            }
        }
        if HOST.set(host).is_err() {
            return Err(1);
        }
        s.frames.store(frames as usize, Release);
        s.rate.store(rate as usize, Release);
        while !s.stop.load(Acquire)
            && s.error.load(Acquire) == 0
            && windows_sys::Win32::System::Threading::WaitForSingleObject(parent, 0) == WAIT_TIMEOUT
        {
            if s.start.load(Acquire) && !s.started.load(Acquire) {
                if (api.start)(obj) != 0 {
                    return Err(1);
                }
                s.started.store(true, Release)
            }
            let mut msg = zeroed();
            for _ in 0..16 {
                if PeekMessageW(&mut msg, null_mut(), 0, 0, PM_REMOVE) == 0 {
                    break;
                }
                TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
            thread::sleep(Duration::from_millis(2))
        }
        if s.started.load(Acquire) {
            (api.stop)(obj);
        }
        Ok(())
    })();
    (api.dispose)(obj);
    run
}
pub fn host(name: &str) -> Res<()> {
    let (o, input, output, pid): (Options, bool, bool, u32) =
        serde_json::from_str(&std::env::var("COOK_AUDIO")?)?;
    let map = Map::open(name, false)?;
    let s = map.data();
    let (_, class) = registry()
        .into_iter()
        .find(|(n, _)| n == &o.asio)
        .ok_or("找不到 ASIO 裝置")?;
    unsafe {
        let parent = windows_sys::Win32::System::Threading::OpenProcess(0x100000, 0, pid);
        if parent.is_null() {
            return Err("主程序已關閉".into());
        }
        let mut cls = 0;
        let mut obj = null_mut();
        if CoInitializeEx(null_mut(), 2) < 0
            || CLSIDFromString(wide(&class).as_ptr(), &mut cls) < 0
            || CoCreateInstance(&cls, null_mut(), 1, &cls, &mut obj) < 0
            || obj.is_null()
        {
            return Err(BUSY.into());
        }
        if let Err(code) = run_driver(s, &o, input, output, parent, obj) {
            s.error.store(code, Release)
        }
        ((**(obj as *const *const Table)).release)(obj);
        CoUninitialize();
        CloseHandle(parent);
    }
    Ok(())
}
pub fn init_air(path: &Path) -> Res<()> {
    let now = Instant::now();
    let o = Options {
        asio: "M-Audio AIR 192 6 ASIO".into(),
        ..Default::default()
    };
    let (_, recv) = RingBuffer::new(1);
    let result = Client::open(
        &o,
        Some(Input {
            mic: None,
            channel: 0,
            meter: Default::default(),
            beat: Default::default(),
            failed: Default::default(),
        }),
        Some(Output {
            epoch:Default::default(),seen:0,last:[0.;2],tail:0,fade_len:RATE/200,
            recv,
            pair: 0,
            beat: Default::default(),
            failed: Default::default(),
            ending: Default::default(),
            errors: Default::default(),
        }),
    );
    let summary = match result {
        Ok(c) => format!(
            "初始化成功，{} Hz、{} 幀，輸入 1、輸出 1+2，未啟動串流。",
            c.rate(),
            c.frames()
        ),
        Err(e) => format!("初始化失敗，{e}"),
    };
    std::fs::write(
        path,
        format!("{summary} 含程序建立及釋放共 {:?}", now.elapsed()),
    )?;
    Ok(())
}
#[test]
fn conversions() {
    for fmt in [16, 17, 18, 19, 20, 24, 25, 26, 27] {
        let mut buf = [0u8; 64];
        for (n, v) in [-1., -0.35, 0., 0.5, 1.].into_iter().enumerate() {
            unsafe {
                write(buf.as_mut_ptr(), fmt, n, v);
                assert!((read(buf.as_ptr(), fmt, n) - v).abs() < 0.00004)
            }
        }
    }
}
