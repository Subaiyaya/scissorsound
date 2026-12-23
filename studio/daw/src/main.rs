#![cfg_attr(not(test), windows_subsystem = "windows")]
#[cfg(test)] mod perf;
mod click;
mod codec;
mod edit;
mod fx;
mod graph;
mod i18n;
mod media;
mod mixer;
mod mp3;
mod offline;
mod pdc;
mod project;
mod rate;
mod realtime_check;
#[cfg(test)]
mod recipe_tests;
mod recipes;
mod surface;
mod suite;
mod timeline;
mod transport;
mod ui;
mod vst;
mod window;
use graph::*;
use mixer::Graph;
use std::path::{Path, PathBuf};
type Frame = [f32; 2];
const RATE: usize = 48000;
const BLOCK: usize = 512;
type Res<T> = Result<T, Box<dyn std::error::Error + Send + Sync>>;
fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(Some(0)).collect()
}
#[cfg(test)]
mod tests;
fn main() {
    let args = std::env::args_os().collect::<Vec<_>>();
    if (4..=5).contains(&args.len()) && args[1]=="--pitch-check" {
        if let Some(dir)=args.get(4){
            let Ok(path)=Path::new(dir).canonicalize() else{std::process::exit(2)};
            if suite::CHECK_DIR.set(path).is_err(){std::process::exit(2)}
        }
        let root=Path::new(&args[3]);
        if let Err(e)=vst::pitch_check(Path::new(&args[2]),root) {
            if let Err(err)=std::fs::write(root.join("pitch-error.txt"),e.to_string()){eprintln!("{err}: {e}")}
            std::process::exit(2)
        }
        return;
    }
    if (3..=4).contains(&args.len()) && args[1]=="--suite-check" {
        let root=Path::new(&args[2]);
        if let Err(e)=suite::check(root,args.get(3).map(PathBuf::from)){
            if let Err(err)=std::fs::write(root.join("suite-error.txt"),e.to_string()){eprintln!("{err}: {e}")}
            std::process::exit(2)
        }
        return;
    }
    if args.len() == 3 && args[1] == "--asio-host" {
        if transport::host(&args[2].to_string_lossy()).is_err() {
            std::process::exit(2)
        }
        return;
    }
    if args.len() == 3 && args[1] == "--init-asio-air" {
        if transport::init_air(Path::new(&args[2])).is_err() {
            std::process::exit(2)
        }
        return;
    }
    if args.len() == 3 && (args[1] == "--devices" || args[1] == "--init-air") {
        if transport::inventory(Path::new(&args[2]), args[1] == "--init-air").is_err() {
            std::process::exit(2)
        }
        return;
    }
    if args.get(1).is_some_and(|a| a == "--realtime-check") {
        if args.len() != 3 || realtime_check::run(Path::new(&args[2])).is_err() {
            std::process::exit(2)
        }
        return;
    }
    if args.get(1).is_some_and(|a| a == "--offline-check") {
        if args.len() != 3 {
            std::process::exit(2)
        }
        if let Err(err) = offline::run(PathBuf::from(&args[2])) {
            eprintln!("{err}");
            std::process::exit(2)
        }
        return;
    }
    if args.get(1).is_some_and(|a| a == "--offline-decode") {
        if args.len() != 4
            || codec::offline_decode(Path::new(&args[2]), Path::new(&args[3])).is_err()
        {
            std::process::exit(2)
        }
        return;
    }
    if args.len() == 4 && args[1] == "--vst-editor" {
        if vst::editor_child(Path::new(&args[2]), Path::new(&args[3])).is_err() {
            std::process::exit(2)
        }
        return;
    }
    if args.len() == 4 && (args[1] == "--probe" || args[1] == "--vst-test") {
        let path = Path::new(&args[2]);
        let dst = Path::new(&args[3]);
        let test = args[1] == "--vst-test";
        let r = if test {
            vst::verify(path, dst)
        } else {
            vst::probe(path, dst)
        };
        if let Err(e) = r {
            if test {
                let _ = std::fs::write(dst.join("plugin-error.log"), e.to_string());
            }
            std::process::exit(2)
        }
        return;
    }
    let bench = std::env::args_os().nth(1).is_some_and(|a| a == "--bench");
    if let Err(e) = unsafe { window::run(bench) } {
        if bench {
            let _ = std::fs::write("bench-error.log", e.to_string());
        } else {
            unsafe {
                windows_sys::Win32::UI::WindowsAndMessaging::MessageBoxW(
                    std::ptr::null_mut(),
                    wide(&i18n::tr(&e.to_string())).as_ptr(),
                    wide(&i18n::tr("開啟失敗")).as_ptr(),
                    0,
                );
            }
        }
        std::process::exit(1)
    }
}

#[cfg(test)]
include!("wave_screens.rs");
