use super::*;

impl App {
    pub(super) fn project_menu(&self,recent_only:bool)->Option<usize>{
        unsafe {
            let m=CreatePopupMenu();
            let recent=if recent_only {m} else {CreatePopupMenu()};
            let add=|menu,id:usize,text:&str,flags| {
                AppendMenuW(menu,flags,id+1,wide(&(if (10..20).contains(&id){std::borrow::Cow::Borrowed(text)}else{i18n::tr(text)}).replace('&',"&&")).as_ptr());
            };
            if !recent_only {
                add(m,1,"建立新專案",0);
                add(m,0,"開啟專案…",0);
                AppendMenuW(m,MF_POPUP,recent as usize,wide(&i18n::tr("最近的專案")).as_ptr());
                add(m,4,"儲存\tCtrl+S",0);
                add(m,5,"另存新檔…\tCtrl+Shift+S",0);
                add(m,2,"開啟目前專案資料夾",0);
                add(m,3,"關於與授權",0);
            }
            if self.recent.is_empty(){add(recent,30,"最近尚無專案",MF_GRAYED)}
            for (i,p) in self.recent.iter().enumerate(){
                let missing=!p.join("song.cook").is_file();
                add(recent,10+i,&p.file_name().unwrap_or_default().to_string_lossy(),if missing{MF_GRAYED}else{0});
                if missing {add(recent,20+i,&format!("移除　{}",p.file_name().unwrap_or_default().to_string_lossy()),0)}
            }
            let mut p=std::mem::zeroed();
            GetCursorPos(&mut p);
            let old=GetWindowTextLengthW(self.hwnd);
            let mut title=vec![0;(old+1)as usize];
            GetWindowTextW(self.hwnd,title.as_mut_ptr(),old+1);
            MENU_PATHS.with(|v|*v.borrow_mut()=Some((recent,self.recent.clone(),title.clone())));
            let id=TrackPopupMenu(m,TPM_RETURNCMD|TPM_RIGHTBUTTON,p.x,p.y,0,self.hwnd,std::ptr::null());
            MENU_PATHS.with(|v|*v.borrow_mut()=None);
            SetWindowTextW(self.hwnd,title.as_ptr());
            DestroyMenu(m);
            (id as usize).checked_sub(1)
        }
    }
    pub(super) fn save_project(&mut self,copy:bool)->Res<bool>{
        if copy || self.pr.unnamed {
            let Some(path)=choose(self.hwnd,"*.cook",true) else{return Ok(false)};
            if !path.extension().is_some_and(|e|e.eq_ignore_ascii_case("cook")){return Err("請使用 .cook 副檔名".into())}
            let dir=path.with_extension("");
            if dir==self.pr.dir {
                self.pr.save_now()?;
                if self.pr.unnamed {fs::remove_file(dir.join(".draft"))?;self.pr.unnamed=false;}
            }else{ self.pr.save_as(dir)?; }
        }else{self.pr.save_now()?}
        self.remember()?;
        self.status=format!("已儲存　{}",self.pr.dir.display());
        Ok(true)
    }
    pub fn confirm_save(&mut self)->Res<bool>{
        if !self.pr.dirty(){return Ok(true)}
        match unsafe{MessageBoxW(self.hwnd,wide(&i18n::tr("是否儲存變更？選擇否會捨棄上次儲存後的修改。")).as_ptr(),wide("Cover Cooker").as_ptr(),MB_YESNOCANCEL|MB_ICONQUESTION)}{
            6=>self.save_project(false),
            7=>{self.pr.discard()?;Ok(true)}
            _=>Ok(false)
        }
    }
}
#[test]
fn japanese_paths_and_history()->Res<()>{
    let root=std::env::temp_dir().join(media::id());
    let mut p=Project::new(root.join("歌 テスト"))?;
    let (key,data)=codec::store(&p.dir,&[[0.1,0.2];480])?;
    p.insert(key,data,false,0)?;
    assert!(p.dirty()&&p.unnamed);
    let dst=root.join("保存 その二");
    p.save_as(dst.clone())?;
    assert!(!p.dirty()&&!p.unnamed);
    p.undo(false)?;
    assert!(p.dirty());
    p.discard()?;
    assert_eq!(Project::open(dst)?.song.len(),480);
    let mut altered=p.song.clone();altered.tracks[0].clips.clear();p.commit(altered)?;
    p.save_now()?;
    assert!(!p.dirty());
    p.undo(false)?;
    p.save_as(root.join("保存 三"))?;
    assert_eq!(Project::open(root.join("保存 その二"))?.song.len(),0);
    assert_eq!(Project::open(root.join("保存 三"))?.song.len(),480);
    let mut a=App::new(std::ptr::null_mut(),root.clone(),p);
    for i in 0..12 {a.pr.dir=root.join(format!("歌 テスト {i}"));a.remember()?;}
    let dirs=App::recent_paths(&root);
    assert_eq!(dirs.len(),10);
    assert_eq!(dirs[0],root.join("歌 テスト 11"));
    drop(a);
    fs::remove_dir_all(root)?;
    Ok(())
}

// 原生子選單的選取通知也支援鍵盤。展開期間讓標題列顯示完整路徑。
thread_local!{
    static MENU_PATHS:std::cell::RefCell<Option<(HMENU,Vec<PathBuf>,Vec<u16>)>>=const{std::cell::RefCell::new(None)};
}
pub(crate) fn menu_hover(hwnd:HWND,id:usize,menu:HMENU){
    MENU_PATHS.with(|v|{
        let v=v.borrow();
        let Some((recent,paths,title))=v.as_ref() else{return};
        let path=if *recent==menu && (11..=30).contains(&id){paths.get((id-11)%10)}else{None};
        let text=path.map(|p|wide(&p.to_string_lossy()));
        unsafe{SetWindowTextW(hwnd,text.as_ref().unwrap_or(title).as_ptr());}
    })
}
