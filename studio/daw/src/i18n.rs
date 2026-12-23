use super::*;
use std::{borrow::Cow,collections::HashMap,sync::{LazyLock,atomic::{AtomicUsize,Ordering}}};
static LANGUAGE:AtomicUsize=AtomicUsize::new(0);
pub const LANGS:[&str;4]=["繁體中文","English","日本語","한국어"];
pub const CODES:[&str;4]=["zh-TW","en","ja","ko"];
static TABLE:LazyLock<HashMap<String,[String;3]>>=LazyLock::new(||{
    let lists=[include_str!("../lang/zh-TW.json"),include_str!("../lang/en.json"),include_str!("../lang/ja.json"),include_str!("../lang/ko.json")].map(|s|serde_json::from_str::<Vec<String>>(s).unwrap());
    lists[0].iter().enumerate().map(|(i,k)|(k.clone(),[1,2,3].map(|j|lists[j][i].clone()))).collect()
});
pub fn index()->usize{LANGUAGE.load(Ordering::Relaxed)}
pub fn set(i:usize){LANGUAGE.store(i.min(3),Ordering::Relaxed)}
pub fn face()->&'static str{["Microsoft JhengHei UI","Segoe UI","Yu Gothic UI","Malgun Gothic"][index()]}
#[link(name="kernel32")]
extern "system"{fn GetUserDefaultUILanguage()->u16;}
fn detect(id:u16)->usize{match id&1023{4=>0,17=>2,18=>3,_=>1}}
pub fn load(root:&Path){
    let i=std::fs::read_to_string(root.join("language.txt")).ok().and_then(|v|CODES.iter().position(|s|*s==v.trim())).unwrap_or_else(||detect(unsafe{GetUserDefaultUILanguage()}));
    set(i)
}
pub fn tr(s:&str)->Cow<'_,str>{
    let i=index();
    if i==0||s.is_ascii(){return Cow::Borrowed(s)}
    if let Some(row)=TABLE.get(s){return Cow::Borrowed(&row[i-1])}
    // 格式化後的組合標籤保留原有數值。先比長片語，避免把「錄音中」拆成「錄音」。
    let mut rest=s;
    let mut out=String::new();
    while let Some(c)=rest.chars().next(){
        if !c.is_ascii()||c.is_ascii_alphabetic(){
            if let Some((key,row))=PARTS.get(&c).and_then(|entries|entries.iter().find(|(k,_)|rest.starts_with(*k))){
                out.push_str(&row[i-1]);rest=&rest[key.len()..];continue
            }
        }
        out.push(c);rest=&rest[c.len_utf8()..]
    }
    Cow::Owned(out)
}
type Entry=(&'static str,&'static [String;3]);
static PARTS:LazyLock<HashMap<char,Vec<Entry>>>=LazyLock::new(||{
    let mut parts=HashMap::<char,Vec<Entry>>::new();
    for(k,v)in TABLE.iter(){parts.entry(k.chars().next().unwrap()).or_default().push((k,v))}
    for v in parts.values_mut(){v.sort_by_key(|(k,_)|std::cmp::Reverse(k.len()))}
    parts
});
#[test]
fn languages(){
    assert_eq!([0x404,1033,1041,1042].map(detect),[0,1,2,3]);
    assert!(TABLE.len()>550);
    for v in TABLE.values(){assert!(v.iter().all(|s|!s.is_empty()))}
    assert_eq!(TABLE["專案"][0],"Project");
}

#[test]
fn persisted_language(){
    let tmp=std::env::temp_dir().join(media::id());
    std::fs::create_dir(&tmp).unwrap();
    for(i,code)in CODES.iter().enumerate(){
        media::atomic(&tmp.join("language.txt"),code.as_bytes()).unwrap();
        load(&tmp);
        assert_eq!(index(),i);
        assert_eq!(tr("專案"),["專案","Project","プロジェクト","프로젝트"][i]);
        assert!(!tr("人聲 01").is_empty());
    }
    set(0);
    std::fs::remove_dir_all(tmp).unwrap();
}
