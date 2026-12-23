//! 單一混音執行緒寫入，子程序讀取。只有建圖時才查登記表。
use super::*;
use std::sync::{
    atomic::{AtomicU32, Ordering::*},
    Arc, Weak,
};
use windows_sys::Win32::{Foundation::*, System::Memory::*};
const N: usize = 64;
#[repr(C)]
struct Packet {
    len: u32,
    audio: [Frame; BLOCK],
    key: [Frame; BLOCK],
}
#[repr(C)]
struct Ring {
    write: AtomicU32,
    read: AtomicU32,
    slots: [Packet; N],
    params: [std::sync::atomic::AtomicU64; 128],
}
pub(super) struct Mapping(HANDLE, *mut Ring, std::sync::atomic::AtomicBool);
unsafe impl Send for Mapping {}
unsafe impl Sync for Mapping {}
static OPEN: Mutex<Option<(u64, Weak<Mapping>)>> = Mutex::new(None);
pub(super) fn register(id: u64, m: &Arc<Mapping>) {
    *OPEN.lock().unwrap() = Some((id, Arc::downgrade(m)));
}
pub(super) fn lookup(id: u64) -> Option<Arc<Mapping>> {
    let g = OPEN.lock().ok()?;
    let (k, m) = g.as_ref()?;
    if *k == id {
        m.upgrade().filter(|x| x.2.load(Acquire))
    } else {
        None
    }
}
impl Mapping {
    pub fn create(name: &str) -> Res<Self> {
        unsafe {
            let h = CreateFileMappingW(
                INVALID_HANDLE_VALUE,
                std::ptr::null(),
                PAGE_READWRITE,
                0,
                std::mem::size_of::<Ring>() as u32,
                wide(name).as_ptr(),
            );
            Self::map(h)
        }
    }
    pub fn open(name: &str) -> Res<Self> {
        unsafe {
            Self::map(OpenFileMappingW(
                FILE_MAP_ALL_ACCESS,
                0,
                wide(name).as_ptr(),
            ))
        }
    }
    unsafe fn map(h: HANDLE) -> Res<Self> {
        if h.is_null() {
            return Err(std::io::Error::last_os_error().into());
        }
        let p = MapViewOfFile(h, FILE_MAP_ALL_ACCESS, 0, 0, std::mem::size_of::<Ring>()).Value;
        if p.is_null() {
            let e = std::io::Error::last_os_error();
            CloseHandle(h);
            return Err(e.into());
        }
        Ok(Self(h, p.cast(), std::sync::atomic::AtomicBool::new(true)))
    }
    // 僅限作用中播放圖。索引溢位時仍以 2 的冪次環繞。
    pub fn disconnect(&self) {
        self.2.store(false, Release)
    }
    pub fn push(&self, a: &[Frame], k: &[Frame]) {
        unsafe {
            if !self.2.load(Acquire) {
                return;
            }
            let w = (*self.1).write.load(Relaxed);
            if w.wrapping_sub((*self.1).read.load(Acquire)) >= N as u32 {
                return;
            }
            let p = &mut (*self.1).slots[w as usize % N];
            p.len = a.len() as u32;
            p.audio[..a.len()].copy_from_slice(a);
            let n = a.len().min(k.len());
            p.key[..n].copy_from_slice(&k[..n]);
            p.key[n..a.len()].fill([0.; 2]);
            (*self.1).write.store(w.wrapping_add(1), Release);
        }
    }
    pub fn pop(&mut self, f: impl FnOnce(&[Frame], &[Frame])) -> bool {
        unsafe {
            let r = (*self.1).read.load(Relaxed);
            if r == (*self.1).write.load(Acquire) {
                return false;
            }
            let p = &(*self.1).slots[r as usize % N];
            let n = (p.len as usize).min(BLOCK);
            f(&p.audio[..n], &p.key[..n]);
            (*self.1).read.store(r.wrapping_add(1), Release);
            true
        }
    }
    pub fn set(&self, id: u32, v: f32) {
        unsafe {
            for cell in &(*self.1).params {
                let old = cell.load(Acquire);
                if old == 0 || (old >> 32) as u32 == id {
                    let value = ((id as u64) << 32) | (v.to_bits() as u64 + 1);
                    if cell.compare_exchange(old, value, Release, Relaxed).is_ok() {
                        return;
                    }
                }
            }
        }
    }
    pub fn changes(&self, mut f: impl FnMut(u32, f64)) {
        unsafe {
            for cell in &(*self.1).params {
                let v = cell.swap(0, AcqRel);
                if v != 0 {
                    f(
                        (v >> 32) as u32,
                        f32::from_bits((v as u32).wrapping_sub(1)) as f64,
                    )
                }
            }
        }
    }
}
impl Drop for Mapping {
    fn drop(&mut self) {
        unsafe {
            UnmapViewOfFile(MEMORY_MAPPED_VIEW_ADDRESS {
                Value: self.1.cast(),
            });
            CloseHandle(self.0);
        }
    }
}
