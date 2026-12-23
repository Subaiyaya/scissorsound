fn main() {
    println!("cargo:rerun-if-changed=../common/ct.h");
    println!("cargo:rerun-if-changed=testfx.cpp");
    let mut b = cc::Build::new();
    b.cpp(true)
        .std("c++17")
        .flag("/utf-8")
        .include("../common")
        .file("testfx.cpp")
        .file("bridge.cpp");
    for file in ["bridge.cpp", "../common/dynamics.h", "../core/push/meter.h"] {
        println!("cargo:rerun-if-changed={file}");
    }
    for tool in [
        "ess", "ride", "glue", "push", "click", "room", "eq", "space", "magnet",
    ] {
        let src = format!("../core/{tool}/{tool}.cpp");
        println!("cargo:rerun-if-changed={src}");
        b.file(src);
    }
    println!("cargo:rerun-if-changed=../core/magnet/scales.h");
    b.file("../core/eq/ivantsov_svf_coeff.cpp");
    println!("cargo:rerun-if-changed=../core/eq");
    b.compile("ct_test");
}
