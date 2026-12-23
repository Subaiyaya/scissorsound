use super::*;
use std::{fs,io::{Read,Write},os::windows::process::CommandExt,process::{Command,Stdio}};

fn syncsafe(n:usize)->[u8;4]{
    [21,14,7,0].map(|s|((n>>s)&127)as u8)
}
fn title(file:&mut fs::File,name:&str)->Res<()>{
    // ID3v2.4 TIT2，長度以 UTF-8 位元組計算，保留原始 CBR Info/LAME 幀。
    file.write_all(b"ID3\x04\0\0")?;
    file.write_all(&syncsafe(name.len()+11))?;
    file.write_all(b"TIT2")?;
    file.write_all(&syncsafe(name.len()+1))?;
    file.write_all(&[0,0,3])?;
    file.write_all(name.as_bytes())?;
    Ok(())
}
pub fn encode(file:&mut fs::File,frames:&[Frame],name:&str,kbps:u16)->Res<()>{
    if !matches!(kbps,128|192|256|320){return Err("MP3 位元率錯誤".into())}
    let encoder=std::env::current_exe()?.with_file_name("lame.exe");
    if !encoder.is_file(){return Err("找不到 MP3 編碼器 lame.exe".into())}
    // 讓 LAME 自行回寫開頭的延遲與補齊樣本數，勿導向不可定位的 stdout。
    let dir=std::env::temp_dir().join(format!("cooker-{}",media::id()));
    fs::create_dir(&dir)?;
    let path=dir.join("mix.mp3");
    let result=(||->Res<()>{
        let mut child=Command::new(encoder)
            .creation_flags(0x08000000)
            .current_dir(&dir)
            .args(["--silent","-r","-s","48","--bitwidth","24","--little-endian","--resample","48","--cbr","-b",&kbps.to_string(),"-","mix.mp3"])
            .stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null()).spawn()?;
        let written=(||->Res<()>{
            let mut pipe=child.stdin.take().ok_or("MP3 編碼失敗")?;
            let mut bytes=Vec::with_capacity(4096*6);
            for chunk in frames.chunks(4096){
                bytes.clear();
                for &v in chunk.as_flattened(){
                    let x=(v*8388608.).round().clamp(-8388608.,8388607.) as i32;
                    bytes.extend_from_slice(&x.to_le_bytes()[..3]);
                }
                pipe.write_all(&bytes)?;
            }
            Ok(())
        })();
        let status=child.wait()?;
        written?;
        if !status.success(){return Err("MP3 編碼失敗".into())}
        let mut encoded=fs::File::open(&path)?;
        let mut header=[0;48];
        encoded.read_exact(&mut header)?;
        if &header[36..40]!=b"Info" || encoded.metadata()?.len()!=u32::from_be_bytes(header[44..48].try_into()?) as u64 * (kbps as u64 *3) + kbps as u64*3 {
            return Err("MP3 長度或延遲資訊不完整".into())
        }
        title(file,name)?;
        file.write_all(&header)?;
        std::io::copy(&mut encoded,file)?;
        Ok(())
    })();
    let _=fs::remove_file(path);
    let _=fs::remove_dir(dir);
    result
}

#[test]
fn utf8_title_size(){
    assert_eq!(syncsafe(129),[0,0,1,1]);
}
#[test]
#[ignore="需在測試程式旁放置發行版 lame.exe"]
fn mp3_roundtrip()->Res<()>{
    let dir=std::env::temp_dir().join(media::id());
    fs::create_dir(&dir)?;
    let mut a:Vec<Frame>=(0..RATE*2+217).map(|i|{
        let x=(i as f32*0.1308997).sin()*0.15;
        [x,-x]
    }).collect();
    a[7000]=[0.87;2];
    for rate in [128,192,256,320]{
        let p=dir.join(format!("歌 テスト {rate}.mp3"));
        encode(&mut fs::File::create(&p)?,&a,"歌 テスト",rate)?;
        let b=codec::decode(&p)?;
        let peak=b.iter().enumerate().max_by(|a,b|a.1[0].abs().total_cmp(&b.1[0].abs())).unwrap().0;
        let delta=codec::measure(&b)?.0-codec::measure(&a)?.0;
        println!("{rate} kbps: peak={peak}, frames={}, LUFS delta={delta:.3}",b.len());
        assert_eq!(peak,7000);
        assert_eq!(b.len(),a.len());
        assert!(delta.abs()<0.6);
        let bytes=fs::read(p)?;
        assert_eq!(&bytes[21..21+"歌 テスト".len()],"歌 テスト".as_bytes());
    }
    fs::remove_dir_all(dir)?;
    Ok(())
}
