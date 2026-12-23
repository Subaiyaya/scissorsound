use super::*;
use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;
struct Counter;
thread_local! {static ALLOCS:Cell<Option<usize>>=const{Cell::new(None)};}
#[global_allocator]
static COUNTER: Counter = Counter;
unsafe impl GlobalAlloc for Counter {
    unsafe fn alloc(&self, l: Layout) -> *mut u8 {
        ALLOCS.with(|c| {
            if let Some(n) = c.get() {
                c.set(Some(n + 1))
            }
        });
        System.alloc(l)
    }
    unsafe fn dealloc(&self, p: *mut u8, l: Layout) {
        System.dealloc(p, l)
    }
}
#[test]
fn editor_tap_is_transparent() -> Res<()> {
    let path = suite::path("Vocal Squeezer");
    let state = snapshot(&new_plugin(&path)?, false)?;
    PATHS
        .lock()
        .unwrap()
        .insert(state.uid.clone(), Scanned::new(&path)?);
    let mut a = Host::open(&state, false)?.unwrap();
    let mut b = Host::open(&state, false)?.unwrap();
    let name = format!("Local\\CookTap-{}", media::id());
    let writer = tap::Mapping::create(&name)?;
    let mut reader = tap::Mapping::open(&name)?;
    b.tap = Some(std::sync::Arc::new(writer));
    b.attach(true);
    let mut input = [[0.; 2]; BLOCK];
    let key = [[0.125; 2]; BLOCK];
    for (i, x) in input.iter_mut().enumerate() {
        *x = [0.25118864 * (i as f32 * 0.78).sin(); 2]
    }
    for n in [64, 128, 512] {
        let mut late = 0;
        let mut allocations = 0;
        for pos in (0..RATE * 60).step_by(n) {
            let clock = Transport::default().block(pos as i64, 120);
            let mut x = input;
            let mut y = input;
            a.run_at(&mut x[..n], &key[..n], clock);
            ALLOCS.with(|c| c.set(Some(0)));
            let start = Instant::now();
            b.run_at(&mut y[..n], &key[..n], clock);
            late += usize::from(start.elapsed().as_secs_f64() > n as f64 / RATE as f64);
            allocations += ALLOCS.with(|c| c.replace(None).unwrap());
            assert!(!a.failed && !b.failed);
            assert_eq!(x, y);
            assert!(reader.pop(|audio, side| {
                assert_eq!(audio, &input[..n]);
                assert_eq!(side, &key[..n]);
            }));
        }
        println!("{n} frames / 60 s: late {late}, allocations {allocations}");
        assert_eq!((late, allocations), (0, 0));
    }
    drop(reader);
    for _ in 0..100 {
        let mut x = input;
        let mut y = input;
        a.run(&mut x, &key);
        b.run(&mut y, &key);
        assert_eq!(x, y);
        assert!(!b.failed);
    }
    Ok(())
}
