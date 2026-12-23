use std::ffi::{c_char, c_void};
type Handle = *mut c_void;
#[repr(C)]
struct Param {
    id: *const c_char,
    name: *const c_char,
    unit: *const c_char,
    min: f32,
    max: f32,
    default: f32,
    step: f32,
    advanced: i32,
}
type Stereo = *mut *mut f32;
#[repr(C)]
struct Api {
    create: unsafe extern "C" fn() -> Handle,
    prepare: unsafe extern "C" fn(Handle, f64, i32, i32) -> i32,
    set: unsafe extern "C" fn(Handle, i32, f32),
    process: unsafe extern "C" fn(Handle, Stereo, i32),
    latency: unsafe extern "C" fn(Handle) -> i32,
    reset: unsafe extern "C" fn(Handle),
    destroy: unsafe extern "C" fn(Handle),
    params: unsafe extern "C" fn(*mut i32) -> *const Param,
    meter: unsafe extern "C" fn(Handle, i32) -> f32,
    side: Option<unsafe extern "C" fn(Handle, Stereo, *const *const f32, i32)>,
}
extern "C" {
    fn cook_api(id: u32) -> *const Api;
}
fn visible_params(id: u32) -> &'static [Param] {
    unsafe {
        let Some(api) = cook_api(id).as_ref() else {
            return &[];
        };
        let mut n = 0;
        let ptr = (api.params)(&mut n);
        // ct_param 表均為各核心的靜態唯讀陣列。
        std::slice::from_raw_parts(ptr, n as usize)
    }
}
pub fn steps(id: u32) -> Vec<(f32, String)> {
    visible_params(id)
        .iter()
        .filter(|p| p.advanced >= 0)
        .map(|p| {
            (
                p.step,
                if p.unit.is_null() {
                    String::new()
                } else {
                    unsafe { std::ffi::CStr::from_ptr(p.unit) }
                        .to_string_lossy()
                        .into_owned()
                },
            )
        })
        .collect()
}
pub fn params(id: u32) -> Vec<(String, f32, f32, f32)> {
    unsafe {
        visible_params(id)
            .iter()
            .filter(|p| p.advanced >= 0)
            .map(|p| {
                (
                    std::ffi::CStr::from_ptr(p.name)
                        .to_string_lossy()
                        .to_string(),
                    p.min,
                    p.max,
                    p.default,
                )
            })
            .collect()
    }
}
pub struct Slot(Handle, &'static Api);
// 每個核心各自擁有 prepare 建立的記憶體，沒有與建立執行緒綁定的資源。
// 只移交唯一擁有者，不允許跨執行緒共用同一實例。
unsafe impl Send for Slot {}
impl Slot {
    pub fn reset(&mut self) {
        unsafe { (self.1.reset)(self.0) }
    }
    pub fn new(id: u32, values: &[f32]) -> Result<Self, String> {
        unsafe {
            let api = cook_api(id).as_ref().ok_or("找不到效果")?;
            let p = (api.create)();
            if p.is_null() {
                return Err("無法建立效果".into());
            }
            let s = Self(p, api);
            if (api.prepare)(p, super::RATE as f64, super::BLOCK as i32, 2) == 0 {
                return Err("效果初始化失敗".into());
            }
            for (i, v) in values.iter().enumerate() {
                (api.set)(p, i as i32, *v)
            }
            (api.reset)(p);
            Ok(s)
        }
    }
    pub fn set(&mut self, index: u32, v: f32) {
        unsafe { (self.1.set)(self.0, index as i32, v) }
    }
    pub fn latency(&self) -> usize {
        unsafe { (self.1.latency)(self.0).max(0) as usize }
    }
    pub fn run(&mut self, x: &mut [super::Frame], key: Option<&[super::Frame]>) {
        unsafe {
            let n = x.len();
            let (mut l, mut r, mut a, mut b) = (
                [0.; super::BLOCK],
                [0.; super::BLOCK],
                [0.; super::BLOCK],
                [0.; super::BLOCK],
            );
            for j in 0..n {
                [l[j], r[j]] = x[j]
            }
            let mut ptr = [l.as_mut_ptr(), r.as_mut_ptr()];
            if let (Some(f), Some(k)) = (self.1.side, key) {
                for j in 0..n {
                    [a[j], b[j]] = k[j]
                }
                f(
                    self.0,
                    ptr.as_mut_ptr(),
                    [a.as_ptr(), b.as_ptr()].as_ptr(),
                    n as i32,
                )
            } else {
                (self.1.process)(self.0, ptr.as_mut_ptr(), n as i32)
            }
            for j in 0..n {
                x[j] = [l[j], r[j]]
            }
        }
    }
}
impl Drop for Slot {
    fn drop(&mut self) {
        unsafe { (self.1.destroy)(self.0) }
    }
}
