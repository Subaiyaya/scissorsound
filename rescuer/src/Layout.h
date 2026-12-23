// SPDX-License-Identifier: AGPL-3.0-only
#pragma once

void Panel::resized(){
    const int w=getWidth(),h=getHeight();
    if(w<=0||h<=0)return;
    frame={};plot={};
    large=w>=1100&&h>=730;
    layoutEmpty=!m;layoutAbout=about;layoutCover=cover;
    int pad=large?28:20, header=large?94:78,rail=large?62:46;
    footer={pad,h-(large?108:90),w-2*pad,large?90:78};
    transport={pad,footer.getY()-(large?76:62),w-2*pad,large?76:62};
    tools={pad,header,w-2*pad,large?52:44};
    stage={pad,tools.getBottom(),w-2*pad,transport.getY()-tools.getBottom()};
    graph=stage.reduced(2).withTrimmedLeft(rail).withTrimmedTop(32).withTrimmedBottom(44);
    getProperties().set("pitchGraph",graph.toString());
    auto live=!cover&&!about;
    brand.setVisible(live);follow.setVisible(live);
    brand.setBounds(roundToInt(w*(large?.3406f:.379f)),4,roundToInt(w*(large?.065f:.069f)),header-8);
    for(auto* b:{&ab,&wet,&repeat,&undo,&redo,&split,&merge,&snap,&tune,&all,&zoomIn,&zoomOut})b->setVisible(live);
    root.setVisible(live);scale.setVisible(live);
    for(int i=0;i<6;++i)controls[i].setVisible(live&&i<2);
    info.setButtonText((cover||about)?utf("返回"):utf("操作說明"));
    info.setBounds(w-pad-102,(header-44)/2,104,44);
    exportButton.setVisible(about&&m);
    exportButton.setBounds(w/2-94,h/2+159,188,46);
    record.setVisible(live);
    record.setComponentID(m?"again":"start");
    if(cover){
        const float ratio=std::min(float(w)/(large?1280:1000),float(h)/(large?800:640));
        card=Rect(roundToInt(ratio*(large?1280:1000)),roundToInt(ratio*(large?800:640))).withCentre(getLocalBounds().getCentre());

        return;
    }
    auto tool=[&](Component& b,int left,int width){b.setBounds(left-2,tools.getCentreY()-18,width+6,38);};
    int x0=pad+14;
    tool(snap,x0,76);tool(root,x0+88,62);tool(scale,x0+164,80);
    tool(split,x0+258,76);tool(merge,x0+346,50);
    scope={x0+406,tools.getCentreY()-16,large?110:102,32};
    all.setBounds(scope.expanded(2,3));
    int end=w-pad-14;
    tool(undo,end-170,50);tool(redo,end-110,50);if(m)tool(record,end-50,50);
    else record.setBounds(Rect(250,68).withCentre({stage.getCentreX(),graph.getCentreY()-15}));
    int tx=pad+209;
    auto bottom=[&](Component& b,int left,int width){b.setBounds(left-2,transport.getCentreY()-20,width+6,42);};
    bottom(ab,tx,86);bottom(wet,tx+88,90);bottom(repeat,tx+189,60);
    bottom(follow,tx+400,66);
    bottom(zoomOut,tx+260,36);bottom(zoomIn,tx+347,44);
    tune.setBounds(end-153,footer.getCentreY()-28,153,56);
    const int half=(tune.getX()-pad-16)/2;
    for(int i=0;i<2;++i)
        controls[i].setBounds(pad+16+i*half+(i?50:82),footer.getCentreY()-19,half-(i?127:159),38);
}

void Panel::motion(){
    for(auto* b:{&record,&ab,&wet,&repeat,&info,&undo,&redo,&split,&merge,&snap,&tune,&all,&zoomIn,&zoomOut,&exportButton}){
        if(!b->isVisible())continue;
        auto& properties=b->getProperties();
        float current=float(properties.getWithDefault("press",0.));
        float next=std::clamp(current+(b->isDown()?.25f:-.25f),0.f,1.f);
        if(next!=current){properties.set("press",double(next));b->repaint();}
    }
}

void Panel::syncScreen(){
    const int phase=p.phase.load();
    const bool armed=p.arm->get(),busy=phase!=Processor::ready&&phase!=Processor::recording;
    if(layoutEmpty!=!m||cover!=layoutCover){resized();repaint();}
    else if(layoutAbout!=about){
        auto keepFrame=frame,keepPlot=plot;
        resized();
        frame=keepFrame;plot=keepPlot;repaint();
    }
    Screen now{seen,phase,p.error.load(),phase==Processor::rendering?p.analysis.load():p.progress.load()/100,selected,first,span,p.key.load(),p.mode.load(),
               armed,dry(),p.loop.load(),scissors,about,dragging,status};
    if(now!=last||record.getButtonText()==utf("擷取")){
        bool ok=m&&!armed&&!about&&!busy&&phase==Processor::ready;
        record.setButtonText(armed?(m?utf("停止"):utf("停止錄入")):busy? (m?utf("處理"):utf("分析中…")):m?utf("重錄"):utf("錄入人聲"));
        record.setEnabled(!busy);
        for(auto* b:{&ab,&wet,&repeat,&zoomIn,&zoomOut})b->setEnabled(ok);
        ok=ok&&!now.dry;
        for(auto* b:{&undo,&redo,&snap,&tune,&all,&split})b->setEnabled(ok);
        split.setToggleState(scissors,dontSendNotification);repeat.setToggleState(p.loop,dontSendNotification);
        ab.setToggleState(now.dry,dontSendNotification);wet.setToggleState(!now.dry,dontSendNotification);
        merge.setEnabled(ok&&chosen()&&selected+1<int(m->notes.size()));
        for(auto& c:controls)c.setEnabled(ok);
        root.setEnabled(ok);scale.setEnabled(ok);
        if(last.revision!=seen||last.selected!=selected||last.first!=first||last.span!=span||
           last.key!=now.key||last.mode!=now.mode||last.dry!=now.dry||last.drag!=dragging)
            plot={};
        last=now;
        if(m){
            auto count=group.empty()?(chosen()?1:0):int(group.size());
            all.setButtonText((chosen()?utf("選取 "):utf("全段 "))+String(chosen()?count:int(m->notes.size()))+utf(" 音"));
            repaint(stage);repaint(tools);repaint(transport);repaint(footer);
        }else{
            all.setButtonText(utf("全段 0 音"));
            repaint(stage);repaint(transport);repaint(footer);
        }
    }
    const int amount=int(controls[0].getValue());
    String apply=amount?utf("全段修音 ")+String(amount)+"%":utf("全段修音（預設 80%）");
    if(tune.getProperties().set("caption",apply)){tune.setTitle(apply);tune.repaint();}
    motion();
    int time=p.playMs.load();followPosition(time);
    if(m&&!about&&!cover&&cursor!=time){
        for(int ms:{cursor,time}){
            int at=roundToInt(x(std::max(ms,0)/5));
            repaint(stage.getIntersection({at-8,stage.getY(),18,stage.getHeight()}));
        }
        repaint(transport.withWidth(206));
    }
    cursor=time;
}
