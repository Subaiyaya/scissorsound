// SPDX-License-Identifier: AGPL-3.0-only
#pragma once

// 背板只有拼貼素材，產品名稱、狀態與所有控制項由 JUCE 繪製。
void Panel::drawFrame(Graphics& g){
    int w=getWidth(),h=getHeight(),ref=large?1280:1000;
    auto area=!cover?getLocalBounds():card;
    auto tex=!cover?(large?ImageFileFormat::loadFrom(BinaryData::editLarge_jpg,BinaryData::editLarge_jpgSize)
                      :ImageFileFormat::loadFrom(BinaryData::editSmall_jpg,BinaryData::editSmall_jpgSize))
              :(large?ImageFileFormat::loadFrom(BinaryData::homeLarge_jpg,BinaryData::homeLarge_jpgSize)
                      :ImageFileFormat::loadFrom(BinaryData::homeSmall_jpg,BinaryData::homeSmall_jpgSize));
    g.fillAll(paper.col("paper"));
    g.setTiledImageFill(paper.fibres,0,0,1);g.fillAll();
    g.setImageResamplingQuality(Graphics::mediumResamplingQuality);
    if(cover)g.drawImage(tex,area.toFloat(),RectanglePlacement::stretchToFit);
    else{
        const int a=stage.getY(),b=h-stage.getBottom();
        // 素材省略音高圖，只含頂部與底部，中間保留八個邏輯像素。
        g.drawImage(tex,0,0,w,a,0,0,ref*2,a*2);
        g.drawImage(tex,0,h-b,w,b,0,(a+8)*2,ref*2,b*2);
    }
    g.addTransform(AffineTransform::scale(float(area.getWidth())/ref,!cover?1.f:float(area.getHeight())/(large?800:640))
                   .translated(float(area.getX()),float(area.getY())));
    auto title=p.getName().toUpperCase();
    auto tag=[&](String s,Rect r,float size,const char* colour,float angle,float stretch=1.f,int weight=900){
        Graphics::ScopedSaveState saved(g);
        g.addTransform(AffineTransform::rotation(angle,float(r.getCentreX()),float(r.getCentreY())));
        paper.text(g,s,r,size,colour,weight,Justification::centred,stretch);
    };
    tag(title.upToFirstOccurrenceOf(" ",false,false),large?Rect(31,17,98,57):Rect(23,15,78,45),
        large?40:32,"ink",-.043f,.82f);
    tag(title.fromFirstOccurrenceOf(" ",false,false),large?Rect(141,8,147,64):Rect(110,7,121,54),
        large?40:32,"card",0,.82f);
    int bx=large?313:255,by=large?27:19;
    tag(PT_SERIES,{bx,by,111,20},14,"ink",-.026f);
    tag(utf("人聲修音　")+paper.data["credit"].toString(),{bx,by+19,111,20},14,"ink",-.026f,1,500);
    tag(!cover?String("A4  /  440 Hz"):String(PT_SERIES).toUpperCase(),
        !cover?(large?Rect(575,21,112,38):Rect(503,19,111,34)):(large?Rect(584,22,160,38):Rect(511,19,151,34)),
        large?16:14,"ink",-.07f,1.06f);
}

String Panel::message()const{
    static const StringArray errors={"",utf("片段太短或資料格式不符"),utf("記憶體不足"),utf("無法讀取音高資料"),
        utf("未偵測到穩定音高，請重錄清楚的單音人聲"),utf("超出時間範圍，兩側需保留間距"),
        utf("請確認宿主時間位置與取樣率（22.05 至 96 kHz）"),utf("沒有可復原或重做的操作"),utf("請切回原錄入取樣率再補錄"),utf("超過 10 分鐘時間軸，請改用另一個插槽")};
    int error=p.error.load();
    if(error>0)return error<errors.size()?errors[error]:utf("無法完成，請重試");
    if(p.phase==Processor::recording)return utf("錄入中　")+String(p.progress.load()/100*.1,1)+utf(" 秒");
    if(p.phase==Processor::rendering||p.phase==Processor::received)
        return (p.limit?utf("已達 10 分鐘上限　"):String())+utf("分析與合成 ")+String(p.analysis.load())+"%";
    if(p.phase!=Processor::ready)return utf("處理中…");
    if(p.limit)return utf("已達 10 分鐘上限，後續未錄入");
    if(p.arm->get())return utf("請在音樂工作站播放人聲軌");
    if(dry()&&m)return utf("原音對照中");
    if(p.loop&&m)return utf("循環中，請在宿主播放");
    if(scissors)return utf("點一下音符要分割的位置");
    return status;
}

void Panel::drawCover(Graphics& g){
    int cx=card.getX()+roundToInt(card.getWidth()*.629f);
    int cy=card.getY()+roundToInt(card.getHeight()*(large?.545f:.535f));
    auto block=[&](int offsetY,int w,int h){return Rect(w,h).withCentre({cx,cy+offsetY});};
    auto badge=block(-118,218,32);
    {
        Graphics::ScopedSaveState saved(g);
        g.addTransform(AffineTransform::rotation(.034f,float(cx),float(badge.getCentreY())));
        g.setColour(paper.col("ink"));g.fillRect(badge);
        paper.text(g,utf("人聲修音　／　蘇白"),badge,16,"card",900);
    }
    auto r=block(-48,large?545:426,86);
    {
        Graphics::ScopedSaveState saved(g);
        g.addTransform(AffineTransform::rotation(-.022f,float(cx),float(r.getCentreY())));
        paper.text(g,p.getName(),r.translated(2,2),large?52:43,"yellow",900);
        paper.text(g,p.getName(),r,large?52:43,"ink",900);
    }
    paper.text(g,utf("把人聲錄進來"),block(20,400,58),30,"ink",0);
    paper.text(g,String(PT_SERIES)+"   /   "+String(JucePlugin_VersionString),block(79,380,34),19,"red",900);
    paper.text(g,utf("部分程式改自 OpenTune　／　AGPLv3"),block(119,400,34),15,"muted");
}

void Panel::drawEmpty(Graphics& g){
    auto r=record.getBounds();
    auto label=Rect(560,32).withCentre({r.getCentreX(),r.getBottom()+22});
    auto msg=message();
    if(msg.isEmpty())msg=utf("按下錄入，再到音樂工作站播放人聲軌。");
    else if(p.phase==Processor::recording)msg+=utf("　／　播完按停止錄入");
    g.setColour(paper.col("plot").withAlpha(.97f));g.fillRoundedRectangle(label.toFloat(),5);
    paper.text(g,msg,label,17,p.error?"playhead":"card",700);
    if(p.phase==Processor::recording){
        auto track=Rect(240,4).withCentre({r.getCentreX(),r.getBottom()+1});
        g.setColour(paper.col("axis"));g.fillRect(track);
        g.setColour(paper.col("playhead"));g.fillRect(track.withWidth(jlimit(0,240,p.progress.load()*240/600000)));
    }
}

void Panel::drawHelp(Graphics& g){
    g.fillAll(Colour(0xb8151515));
    auto r=Rect(790,474).withCentre(getLocalBounds().getCentre());
    g.setColour(paper.col("red"));g.fillRect(r.translated(6,6));
    g.setColour(paper.col("card"));g.fillRect(r);g.setColour(paper.col("ink"));g.drawRect(r,3);
    r.reduce(28,18);
    paper.text(g,p.getName()+utf("　操作說明"),r.removeFromTop(52),26,"ink",900);
    StringArray lines={utf("按「錄入人聲」再播放，停止後分析。最多 10 分鐘，重錄只換播放範圍。"),
        utf("空白拖曳框選，Shift 或 Ctrl 加減選，Ctrl+A 全選，Esc 取消。"),
        utf("↑↓ 半音，Shift 微調，Ctrl 八度。←→ 選音，S 剪刀，M 合併，Enter 對齊。"),
        utf("Ctrl／Alt＋滾輪縮放時間／音高，Shift＋滾輪橫移，滾輪直移。"),
        utf("Ctrl+Z 復原，Ctrl+Y 或 Ctrl+Shift+Z 重做。Ctrl+0 看選取，加 Shift 看整首。"),
        utf("部分程式改自 OpenTune 1.7.7　／　WORLD 音高分析　／　JUCE　／　VST3 SDK"),
        utf("蘇白改作　AGPLv3　無擔保　原始碼與授權見隨附專案及 LICENSES"),
        utf("拼貼美術　蘇白 CC BY 4.0　／　Noto Sans TC、Noto Serif TC　SIL OFL 1.1")};
    for(int i=0;i<lines.size();++i)
        paper.text(g,lines[i],r.removeFromTop(36),i<5?16:14,i<5?"ink":"muted",500,Justification::centredLeft);
    if(!m||status.isNotEmpty())paper.text(g,status.isEmpty()?utf("按 Esc 或右上角返回"):status,r.removeFromTop(30),15,"red");
}

void Panel::drawPlot(Graphics& g){
    auto ink=[&](const char* c){g.setColour(paper.col(c));};
    int left=stage.getX()+2,right=stage.getRight()-2,rail=graph.getX()-left;
    ink("plot");g.fillRect(stage);ink("ink");g.drawRect(stage,2);
    const int tick=span>60000?12000:span>24000?6000:span>6000?2000:span>2500?500:span>1200?200:span>500?100:span>250?50:20;
    auto rowName=[&](int midi){return MidiMessage::getMidiNoteName(midi,true,true,4);};
    for(int i=0;i<=rows;++i){
        int midi=int(std::ceil(top))-i;
        int yy=std::max(graph.getY(),roundToInt(y(float(midi))-.5f*row()));
        int hh=std::min(graph.getBottom(),roundToInt(y(float(midi))+.5f*row()))-yy;
        if(hh<=0||midi<1||midi>127)continue;
        bool black=MidiMessage::isMidiNoteBlack(midi);
        bool marked=chosen()&&roundToInt(centre(selected))==midi;
        ink(black?"sharp":"plot");g.fillRect(left,yy,right-left,hh);
        ink(marked?"yellow":black?"blackKeys":"keys");g.fillRect(left,yy,rail,hh);
        ink("grid");g.drawHorizontalLine(yy,float(left),float(right));
        bool inKey=p.mode.load()!=0&&std::abs(pt_snap(float(midi),p.key,p.mode)-midi)<.01f;
        if(hh>=12||(hh>=row()-.5f&&i%std::max(1,int(std::ceil(12.f/row())))==0))
            paper.text(g,(inKey?utf("· "):String())+rowName(midi),{left,yy,rail,std::max(hh,12)},
                       jlimit(9.f,14.f,row()*.65f),marked?"ink":"axis");
    }
    paper.text(g,utf("秒"),{left,stage.getY()+2,rail,32},12,"axis");
    for(int k=first-first%tick;k<=first+span;k+=tick){
        for(int j=0;j<4;++j){
            int xx=roundToInt(x(k+j*tick/4));
            if(xx<graph.getX()||xx>=right)continue;
            g.setColour(paper.col("grid").withAlpha(j==0?1.f:.38f));
            g.drawVerticalLine(xx,float(graph.getY()),float(graph.getBottom()));
            if(j==0&&xx+36<=right)paper.text(g,String(k*.005,k%200==0?0:k%20==0?1:2)+" s",
                {std::max(graph.getX()+4,xx-18),stage.getY()+2,60,32},12,"axis",700,Justification::centredLeft);
        }
    }
    const int wave=graph.getBottom();
    paper.text(g,utf("全段"),{left,wave,rail,44},12,"axis");
    ink("grid");g.drawHorizontalLine(wave,float(left),float(right));g.drawVerticalLine(graph.getX(),float(wave),float(wave+44));
    if(!m)return;
    const auto& samples=m->clip->peaks;
    int width=graph.getWidth(),count=int(samples.size());
    ink("axis");
    for(int i=0;i<width&&count>0;i+=3){
        auto a=samples.begin()+int(int64(i)*count/width);
        auto b=samples.begin()+int(int64(std::min(i+3,width))*count/width);
        if(a==b)continue;
        float bottom=0,peak=0;for(;a!=b;++a){bottom=std::min(bottom,a->first);peak=std::max(peak,a->second);}
        auto level=[](float v){return jlimit(-19.f,19.f,37.f*v);};
        float lo=level(bottom),hi=level(peak);
        if(hi-lo>.1f)g.fillRect(float(graph.getX()+i),wave+22.f-hi,1.45f,std::max(1.f,hi-lo));
    }
    int duration=std::max(1,int(m->curve.size()));
    if(span<duration){
        ink("yellow");
        g.drawRect(float(graph.getX())+float(first)*width/duration,wave+1.f,float(span)*width/duration,42.f,1.5f);
    }
    Graphics::ScopedSaveState saved(g);
    g.reduceClipRegion(graph);
    auto trace=[&](const Audio& f,bool src){
        Path line;bool on=false;
        for(int k=first;k<std::min(first+span,int(f.size()));++k){
            if(f[k]<=0){on=false;continue;}
            if(span>width*3&&(k-first)%std::max(1,span/(width*2))!=0)continue;
            float yy=y(pt::freqToMidi(f[k]));
            if(on)line.lineTo(x(k),yy);else line.startNewSubPath(x(k),yy);
            on=true;
        }
        if(src){
            float pattern[]={5,5};Path dashed;
            PathStrokeType(4.f).createDashedStroke(dashed,line,pattern,2);
            ink("ink");g.fillPath(dashed);dashed.clear();
            PathStrokeType(2.f).createDashedStroke(dashed,line,pattern,2);
            ink("card");g.fillPath(dashed);
        }else{
            ink("ink");g.strokePath(line,PathStrokeType(6,PathStrokeType::curved));
            ink("line");g.strokePath(line,PathStrokeType(2.5f,PathStrokeType::curved));
        }
    };
    if(dry()){trace(m->clip->f0,false);return;}

    for(int i=0;i<int(m->notes.size());++i){
        if(m->notes[i].right<first||m->notes[i].left>first+span)continue;
        if(span>width*4&&(!picked(i)||group.size()>128)){
            ink(picked(i)?"yellow":"note");g.fillRect(x(m->notes[i].left),y(centre(i))-1,1.5f,2.f);continue;
        }
        auto r=box(i);
        if(!r.intersects(graph.toFloat())||(dragging&&picked(i)))continue;
        if(picked(i)){
            ink("line");g.drawRoundedRectangle(r.expanded(3),4,2);
            ink("ink");g.drawRoundedRectangle(r.expanded(1),3,2);
        }
        ink(picked(i)?"yellow":"note");g.fillRoundedRectangle(r,3);
        if(r.getWidth()>=14){
            g.setColour(paper.col("ink").withAlpha(.58f));
            for(auto xx:{r.getX()+3,r.getRight()-5})g.fillRect(xx,r.getY()+r.getHeight()*.25f,2.f,r.getHeight()*.5f);
        }
    }
    if(dragging)
        for(int i=0;i<int(m->notes.size());++i)
            if(picked(i)){
                auto& t=m->notes[i];
                int a=roundToInt(x(t.left)),b=roundToInt(x(t.right));
                g.excludeClipRegion({a,graph.getY(),std::max(1,b-a),graph.getHeight()});
            }
    if(m->changed)trace(m->clip->f0,true);
    trace(m->curve,false);
    if(span>width*4)return;
    for(int i=0;i<int(m->notes.size());++i)
        if(!(dragging&&picked(i))&&markedNote(i))drawMark(g,box(i));
}

void Panel::drawMark(Graphics& g,Rectangle<float> r){
    if(!r.intersects(graph.toFloat()))return;
    float px=std::min(r.getRight()-4.f,float(graph.getRight()-4));
    float py=r.getY()+1;
    g.setColour(paper.col("ink").withAlpha(.52f));g.fillEllipse(px-4,py-4,8,8);
    g.setColour(paper.col("card").withAlpha(.88f));g.fillEllipse(px-3,py-3,6,6);
}

void Panel::drawDrag(Graphics& g){
    Graphics::ScopedSaveState saved(g);g.reduceClipRegion(graph);
    for(int i=0;i<int(m->notes.size());++i){
        if(!picked(i))continue;
        auto r=box(i);
        auto& old=m->notes[i];
        auto ghost=r.withX(x(old.left)).withWidth(std::max(3.f,x(old.right)-x(old.left)-1)).withCentre({(x(old.left)+x(old.right))*.5f,y(centre(i))});
        g.setColour(paper.col("card").withAlpha(.55f));g.drawRoundedRectangle(ghost,3,2);
        if(!r.intersects(graph.toFloat()))continue;
        g.setColour(paper.col("line"));g.drawRoundedRectangle(r.expanded(3),4,2);
        g.setColour(paper.col("yellow"));g.fillRoundedRectangle(r,3);
        g.setColour(paper.col("ink"));
        for(float xx:{r.getX()+3,r.getRight()-5})g.fillRect(xx,r.getY()+r.getHeight()*.25f,2.f,r.getHeight()*.5f);
        auto& t=m->notes[i];
        Path curve;bool on=false;
        for(int k=std::max(0,t.left);k<std::min(t.right,int(m->curve.size()));++k){
            if(m->curve[k]<=0){on=false;continue;}
            auto xx=r.getX()+r.getWidth()*(k-t.left)/std::max(1,t.right-t.left);
            auto yy=y(pt::freqToMidi(m->curve[k])+offset);
            if(on)curve.lineTo(xx,yy);else curve.startNewSubPath(xx,yy);
            on=true;
        }
        g.strokePath(curve,PathStrokeType(5));
        g.setColour(paper.col("line"));g.strokePath(curve,PathStrokeType(2.5f));
        if(markedNote(i))drawMark(g,r);
    }
}

void Panel::drawControls(Graphics& g){
    auto msg=m?message():utf("最長 10 分鐘");
    if(g.clipRegionIntersects(tools)){
        String hint=!m?String():scissors?utf("點一下音符下刀"):utf("上下調音、左右移動，雙擊對齊");
        if(chosen()){
            float pitch=centre(selected)+offset;
            int midi=roundToInt(pitch),cents=roundToInt((pitch-midi)*100);
            hint=MidiMessage::getMidiNoteName(midi,true,true,4)+"   "+(cents>=0?"+":"")+String(cents)+utf(" 音分　Shift 微調");
        }
        paper.text(g,hint,{scope.getRight()+12,tools.getY(),undo.getX()-scope.getRight()-18,tools.getHeight()},14,"ink",500,Justification::centredLeft);
    }
    if(g.clipRegionIntersects(transport)){
        int x0=transport.getX(),cy=transport.getCentreY();
        auto time=[](int ms){ms=std::max(ms,0);return String(ms/60000)+":"+String((ms/1000)%60).paddedLeft('0',2)+"."+String((ms/100)%10);};
        // 唱片顯示宿主播放狀態，外掛本身不控制 DAW 播放。
        for(int rad=24;rad>=15;rad-=2){
            g.setColour(rad%4==0?paper.col("ink"):Colour(0xff35312c));
            g.fillEllipse(float(x0+24-rad),float(cy-rad),float(rad*2),float(rad*2));
        }
        g.setColour(paper.col("red"));g.fillEllipse(float(x0+9),float(cy-15),30.f,30.f);
        g.setColour(paper.col("card"));g.drawEllipse(float(x0+9),float(cy-15),30.f,30.f,1);
        g.fillEllipse(float(x0+21),float(cy-3),6.f,6.f);
        Rect clockBox{x0+58,cy-17,83,34};
        g.setColour(paper.col("ink"));g.fillRect(clockBox);
        paper.text(g,time(cursor),clockBox,19,"card",900);
        paper.text(g,"/ "+time(m?int(m->clip->raw.size()*1000LL/m->clip->rate):0),{x0+141,cy-17,64,34},14,"ink",500);
        auto factor=m?std::max(1.f,float(m->curve.size())/span):1.f;
        paper.text(g,String(factor,factor==std::floor(factor)?0:1)+utf("×"),{zoomOut.getRight(),cy-17,zoomIn.getX()-zoomOut.getRight(),34},14,"ink",900);
        if(m&&g.clipRegionIntersects(transport.withLeft(zoomIn.getRight()))&&msg.isEmpty()){
            int n=0;
            for(auto& t:m->notes)if(t.center!=t.target||t.flat!=0||t.left!=t.begin||t.right!=t.end)++n;
            msg=utf("已修 ")+String(n)+utf(" 音");
        }
        paper.text(g,msg,{follow.getRight()+8,cy-18,transport.getRight()-follow.getRight()-12,36},16,"red",900,Justification::centredRight);
    }
    if(g.clipRegionIntersects(footer)){
        for(int i=0;i<2;++i){
            auto r=controls[i].getBounds();int lead=i?50:82;
            Rect box0{r.getX()-lead,r.getY()+2,r.getWidth()+lead+60,34};
            g.setColour(paper.col("card"));g.fillRect(box0);
            paper.text(g,names[i],box0.removeFromLeft(lead),16);
            paper.text(g,mixed[i]?utf("混合"):String(int(controls[i].getValue()))+"%",box0.removeFromRight(60),18,"ink",900);
        }
    }
}

void Panel::paint(Graphics& g){
    if(getWidth()<=0||getHeight()<=0)return;
    float physical=g.getInternalContext().getPhysicalPixelScaleFactor();
    float budget=std::sqrt(8000000.f/(getWidth()*getHeight()+std::max(0,stage.getWidth()*stage.getHeight())));
    float scaleFactor=std::min(budget,jlimit(1.f,2.f,physical));
    if(std::abs(scaleFactor-dpi)>.001f){dpi=scaleFactor;frame={};plot={};}
    auto layer=[&](Image& image,Rect r,auto paintLayer){
        if(r.isEmpty()||!g.clipRegionIntersects(r))return;
        if(image.isNull()){
            image=Image(Image::RGB,roundToInt(r.getWidth()*dpi),roundToInt(r.getHeight()*dpi),false,SoftwareImageType());
            Graphics buffer(image);
            buffer.addTransform(AffineTransform::translation(float(-r.getX()),float(-r.getY()))
                .scaled(float(image.getWidth())/r.getWidth(),float(image.getHeight())/r.getHeight()));
            (this->*paintLayer)(buffer);
        }
        g.drawImage(image,r.toFloat(),RectanglePlacement::stretchToFit);
    };
    if(cover||about||!stage.contains(g.getClipBounds()))layer(frame,getLocalBounds(),&Panel::drawFrame);
    if(cover){drawCover(g);return;}
    if(about){
        layer(plot,stage,&Panel::drawPlot);
        drawHelp(g);return;
    }
    layer(plot,stage,&Panel::drawPlot);
    if(!m){drawEmpty(g);drawControls(g);return;}
    if(g.clipRegionIntersects(stage)){
        if(dragging&&chosen()&&!dry())drawDrag(g);
        if(nav==Nav::box&&!marquee.isEmpty()){
            g.setColour(paper.col("yellow").withAlpha(.15f));g.fillRect(marquee);
            g.setColour(paper.col("yellow"));g.drawRect(marquee,2);
        }
        float xx=x(std::max(cursor,0)/5);
        if(xx>=graph.getX()&&xx<graph.getRight()){
            g.setColour(paper.col("playhead"));
            g.fillRect(xx,stage.getY()+2.f,2.f,stage.getHeight()-4.f);
            Path marker;marker.addTriangle(xx-5,stage.getY()+3.f,xx+7,stage.getY()+3.f,xx+1,stage.getY()+13.f);
            g.fillPath(marker);
        }
    }
    if(!dry()){
        Graphics::ScopedSaveState clip(g);g.reduceClipRegion(graph);
        auto legend=Rect(graph.getRight()-150,graph.getY(),150,20);
        g.setColour(paper.col("ink").withAlpha(.9f));g.fillRect(legend);
        paper.text(g,utf("虛線 原音　實線 修後"),legend,12,"card");
        int i=dragging?selected:hovered;
        if(i>=0&&i<int(m->notes.size())){
            auto r=box(i);auto& t=m->notes[i];
            auto note=[](float v){return MidiMessage::getMidiNoteName(roundToInt(v),true,true,4);};
            float pitch=centre(i);int cents=roundToInt(100*(pitch-roundToInt(pitch)));
            String s=note(pitch)+"  "+(cents>=0?"+":"")+String(cents)+utf(" 音分");
            if(markedNote(i))s+=utf("　音色可能改變");
            if(dragging){
                if(axis==1){
                    int len=t.right-t.left,now=len+edge*delta;
                    s=String((edge?len:t.left)*.005,3)+utf(" 秒 → ")+String((edge?now:t.left+delta)*.005,3)+utf(" 秒");
                    if(edge)s+="  ×"+String(double(now)/len,2);
                }else s=note(pitch)+utf(" → ")+note(pitch+offset)+"  "+(offset>=0?"+":"")+
                    (fine?String(offset*100,1)+utf(" 音分"):String(offset,2)+utf(" 半音"));
            }else if(scissors){
                float dash[]={4,3};
                g.setColour(paper.col(splitFrame(t,preview)<0?"red":"ink"));
                g.drawDashedLine(Line<float>(x(preview),r.getY()-4,x(preview),r.getBottom()+4),dash,2,2);
                s=String(preview*.005,3)+utf(" 秒");
            }else if(hotEdge){
                g.setColour(paper.col("card"));g.fillRect(hotEdge<0?r.getX()+1:r.getRight()-5,r.getY()+2,4.f,r.getHeight()-4);
            }
            auto b=readoutBounds(r.getSmallestIntegerContainer());
            g.setColour(paper.col("card"));g.fillRect(b);g.setColour(paper.col("ink"));g.drawRect(b,2);
            paper.text(g,s,b.reduced(4),14);
        }
    }
    drawControls(g);
}
