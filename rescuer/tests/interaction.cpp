// SPDX-License-Identifier: AGPL-3.0-only
#include "../src/Plugin.cpp"
#include <fstream>
#include <iostream>
#include <chrono>
#define CHECK(x) do{if(!(x))throw std::runtime_error(#x);}while(false)
struct Position final:AudioPlayHead{
    int64 frame=0;
    Optional<PositionInfo> getPosition()const override{
        PositionInfo s;s.setTimeInSamples(frame);s.setIsPlaying(true);return s;
    }
};
struct PanelCheck{
    static void run(Processor& p,Panel& e,Position& pos){
        auto wait=[&](){
            for(int i=0;i<2000&&p.phase!=Processor::ready;++i)Thread::sleep(2);
            CHECK(p.phase==Processor::ready&&!p.error);e.timerCallback();
            return e.m;
        };
        auto shot=[&](const String& name){
            e.timerCallback();
            auto image=e.createComponentSnapshot(e.getLocalBounds(),true,1,SoftwareImageType());
            FileOutputStream out(File::getCurrentWorkingDirectory().getChildFile(name+".png"));
            out.setPosition(0);out.truncate();CHECK(PNGImageFormat().writeImageToStream(image,out));
        };
        auto mouse=[&](Point<float> a,Point<float> b,int mods=0,int clicks=1){
            return MouseEvent(Desktop::getInstance().getMainMouseSource(),b,ModifierKeys(ModifierKeys::leftButtonModifier|mods),1,0,0,0,0,&e,&e,Time::getCurrentTime(),a,Time::getCurrentTime(),clicks,a!=b);
        };
        auto tap=[&](Point<float> a,int mods=0,int clicks=1){auto ev=mouse(a,a,mods,clicks);e.mouseDown(ev);e.mouseUp(ev);wait();};
        auto key=[&](int k,int mods=0){CHECK(e.keyPressed(KeyPress(k,ModifierKeys(mods),0)));wait();};
        constexpr int ctrl=ModifierKeys::ctrlModifier,alt=ModifierKeys::altModifier,shift=ModifierKeys::shiftModifier;
        auto base=wait();CHECK(base&&base->notes.size()>=3);
        auto graph=e.graph;
        auto index=-1;
        for(int i=0;i+1<int(base->notes.size());++i){
            auto& a=base->notes[i];auto& b=base->notes[i+1];
            if(a.right==b.left&&a.center==b.center&&std::abs(e.centre(i)-e.centre(i+1))>.6f){index=i;break;}
        }
        CHECK(index>=0);
        if (auto* mode=std::getenv("PT_WAVE")) {
            auto invoke=[&](int k,int mods=0){return e.keyPressed(KeyPress(k,ModifierKeys(mods),0));};
            auto original=e.m->notes;
            auto a=index,b=index+1;
            auto selectA=[&]{
                e.clearGroup();
                e.view(original[a].left-40,240,original[a].target+6,11);
                tap(e.box(a).getCentre());CHECK(e.selected==a);
            };
            selectA();
            if(String(mode)=="tap"||String(mode)=="cancel"){
                // Put a known edit on the stack. One undo must still reach base.
                auto marker=original;marker.back().target+=.25f;CHECK(p.edit(marker));wait();
                auto marked=e.m;auto rev=p.revision.load();
                if(String(mode)=="tap"){
                    for(int pixels:{0,1,2}){
                        selectA();auto pt=e.box(b).getCentre(),end=pt.translated(0,-float(pixels));
                        for(bool add:{true,false}){
                            e.mouseDown(mouse(pt,pt,shift));e.mouseDrag(mouse(pt,end,shift));
                            CHECK(e.pending==b&&!e.dragging);e.mouseUp(mouse(pt,end,shift));wait();
                            CHECK(e.picked(a)&&e.picked(b)==add&&e.m==marked&&p.revision==rev);
                        }
                        std::cout<<"tap "<<pixels<<" px PASS"<<std::endl;
                    }
                    auto pt=e.box(b).getCentre();
                    e.mouseDown(mouse(pt,pt,shift));e.mouseDrag(mouse(pt,pt.translated(0,-3),shift));
                    CHECK(e.dragging&&e.selected==b&&!e.picked(a)&&std::abs(e.offset*e.row()-.3f)<.001f);
                    e.cancelGesture();
                }else{
                    for(int kind:{0,1,2}){
                        selectA();auto r=e.box(a);auto pt=r.getCentre();
                        if(kind==2)pt.x=r.getRight()-2;
                        auto end=kind?pt.translated(25,0):pt.translated(0,-50);
                        e.mouseDown(mouse(pt,pt));e.mouseDrag(mouse(pt,end));
                        CHECK(e.dragging&&(kind?e.delta!=0:e.offset!=0)&&e.edge==(kind==2?1:0));
                        CHECK(invoke(KeyPress::escapeKey));
                        CHECK(!e.dragging&&!e.delta&&!e.offset&&e.box(a)==r);
                        e.mouseDrag(mouse(pt,end));e.mouseUp(mouse(pt,end));wait();
                        CHECK(e.m==marked&&p.revision==rev&&e.box(a)==r);
                        std::cout<<"cancel "<<kind<<" PASS"<<std::endl;
                    }
                }
                key('Z',ctrl);CHECK(e.m==base);
            }else if(String(mode)=="UX"){
                for(auto* child:e.getChildren())if(child->isVisible())
                    if(auto* client=dynamic_cast<TooltipClient*>(child))CHECK(client->getTooltip().isNotEmpty());
                auto capture=[&](String id){
                    for(float factor:{1.f,1.5f,2.f}){
                        auto img=e.createComponentSnapshot(e.getLocalBounds(),true,factor,SoftwareImageType());
                        FileOutputStream out(File::getCurrentWorkingDirectory().getChildFile(id+"-"+String(int(factor*100))+".png"));
                        out.setPosition(0);out.truncate();CHECK(PNGImageFormat().writeImageToStream(img,out));
                    }
                };
                for(auto v:{Point<int>(1920,1040),Point<int>(1536,824),Point<int>(1280,680)}){
                    auto sz=Panel::safeSize({0,0,v.x,v.y},2560,1600);
                    CHECK(sz.x+20<=v.x&&sz.y+40<=v.y);
                }
                CHECK(Panel::safeSize({0,0,900,580},1280,800)==Point<int>(1000,640));
                for(int width:{1000,1280}){
                    e.setSize(width,width==1000?640:800);selectA();
                    auto r=e.box(a);
                    for(int x=int(r.getX()+1);x<r.getRight();++x){
                        Point<float> pt{float(x),r.getCentreY()};
                        auto ev=mouse(pt,pt);
                        e.mouseMove(ev);int side=e.hotEdge;
                        CHECK(e.hovered==a);
                        e.mouseDown(ev);CHECK(e.edge==side);e.mouseUp(ev);
                    }
                    e.split.onClick();auto pt=r.getCentre();pt.x=r.getX()+1;
                    auto ev=mouse(pt,pt);e.mouseMove(ev);CHECK(e.splitFrame(original[a],e.preview)<0);
                    capture("invalid-"+String(width));tap(pt);CHECK(e.m->notes.size()==original.size());
                    pt=r.getCentre();e.mouseMove(mouse(pt,pt));int cut=e.preview;
                    capture("cut-"+String(width));tap(pt);CHECK(e.m->notes[a].right==cut);
                    e.undo.onClick();wait();selectA();
                    e.mouseDown(mouse(pt,pt,shift));e.mouseDrag(mouse(pt,pt.translated(0,-20),shift));
                    capture("drag-"+String(width));e.cancelGesture();
                    for(int x:{e.graph.getX(),e.graph.getRight()})for(int y:{e.graph.getY(),e.graph.getBottom()})
                        CHECK(e.graph.contains(e.readoutBounds({x,y,10,10})));
                }
                selectA();tap(e.box(b).getCentre(),shift);
                auto notes=e.m->notes;notes[a].strength=.3f;notes[b].strength=.8f;CHECK(p.edit(notes));wait();
                e.showSettings();CHECK(e.mixed[0]);capture("mixed");
                CHECK(e.m->notes[a].strength==.3f&&e.m->notes[b].strength==.8f);
                e.followPaused=false;e.first=0;e.span=200;
                for(int i=0;i<int(e.m->curve.size());i+=30){
                    e.followPosition(i*5);CHECK(e.first<=i&&i<e.first+e.span);
                }
                e.cursor=10;e.view(30,200,60,11);
                for(int i=0;i<120;++i)e.followPosition(3000+i*16);
                CHECK(e.first==30);e.followPosition(-1);e.followPosition(3000);CHECK(e.first==580);
                selectA();auto pt=e.box(a).getCentre();Point<float> end{float(e.graph.getRight()-1),pt.y};
                int start=e.first;e.mouseDown(mouse(pt,pt));e.mouseDrag(mouse(pt,end));
                for(int i=0;i<30;++i)e.scrollSide();
                CHECK(e.first>start);int expected=e.m->notes[a].left+e.delta;
                e.mouseUp(mouse(pt,end));wait();CHECK(e.m->notes[a].left==expected);
            }else if(String(mode)=="C1"){
                for(int rows:{11,40}){
                    e.view(original[a].left-40,240,original[a].target+rows/2,rows);
                    auto start=e.box(b).getCentre(),end=start.translated(0,-10);
                    e.mouseDown(mouse(start,start,shift));
                    CHECK(e.selected==a&&!e.picked(b));
                    e.mouseDrag(mouse(start,end,shift));
                    CHECK(e.selected==b&&!e.picked(a));
                    CHECK(std::abs(e.offset*e.row()/10-.1)<.02);
                    auto value=e.offset;
                    e.mouseDrag(mouse(start,end));CHECK(std::abs(e.offset-value)<=.01f);
                    e.mouseDrag(mouse(start,end,shift));CHECK(std::abs(e.offset-value)<=.01f);
                    shot("fine-"+String(rows));
                    e.mouseUp(mouse(start,end,shift));wait();
                    CHECK(e.m->notes[a].target==original[a].target);
                    CHECK(std::abs(e.m->notes[b].target-original[b].target-value)<.001f);
                    e.undo.onClick();wait();selectA();
                }
                tap(e.box(b).getCentre(),shift);CHECK(e.picked(a)&&e.picked(b));
                tap(e.box(b).getCentre(),shift);CHECK(e.picked(a)&&!e.picked(b));
            }else{
                CHECK(!invoke(KeyPress::spaceKey)&&!invoke(KeyPress::homeKey)&&!invoke('S',ctrl)&&!invoke('L'));
                key('S');CHECK(e.scissors);key(KeyPress::escapeKey);CHECK(!e.scissors&&e.chosen());
                key(KeyPress::rightKey);CHECK(e.selected==b);
                key(KeyPress::leftKey);CHECK(e.selected==a);
                auto delta=[&](float d){CHECK(std::abs(e.m->notes[a].target-original[a].target-d)<.001f);};
                key(KeyPress::upKey,shift);delta(.1f);key('Z',ctrl);delta(0);
                key('Y',ctrl);delta(.1f);key('Z',ctrl);key('Z',ctrl|shift);delta(.1f);
                key(KeyPress::downKey,shift);delta(0);
                key(KeyPress::upKey,ctrl);delta(12);key(KeyPress::downKey,ctrl);delta(0);
                key(KeyPress::upKey);delta(1);key(KeyPress::downKey);delta(0);
                key(KeyPress::returnKey);CHECK(std::abs(e.m->notes[a].target-std::round(e.centre(a)))<.001f);
                key('M');CHECK(e.m->notes.size()+1==original.size());
                key(KeyPress::escapeKey);CHECK(!e.chosen());
                for(int modeIndex:{0,1,2}){
                    auto model=e.m;
                    if(modeIndex==0)e.m={};
                    if(modeIndex==1)p.compare=true;
                    if(modeIndex==2)*p.arm=true;
                    auto revision=p.revision.load();
                    CHECK(invoke('Z',ctrl));
                    invoke('Y',ctrl);invoke('Z',ctrl|shift);invoke('M');invoke('S');
                    for(int k:{KeyPress::upKey,KeyPress::downKey,KeyPress::leftKey,KeyPress::rightKey,KeyPress::returnKey,KeyPress::escapeKey})
                        for(int mods:{0,int(shift),int(ctrl)})invoke(k,mods);
                    CHECK(p.revision==revision&&!e.scissors);
                    e.m=model;p.compare=false;*p.arm=false;
                }
            }
            std::cout<<mode<<" PASS"<<std::endl;return;
        }
        auto splitAt=base->notes[index].right;
        auto prior=*base->result;
        tap(e.box(index).getCentre());e.merge.onClick();wait();
        CHECK(e.m->notes.size()+1==base->notes.size()&&*e.m->result==prior);
        tap(e.box(index).getCentre());key('0',ctrl);key(KeyPress::escapeKey);
        shot("before-split");
        e.split.onClick();
        tap({e.x(splitAt+.5f),e.box(index).getCentreY()});
        CHECK(e.m->notes.size()==base->notes.size()&&*e.m->result==prior);
        for(int j:{index,index+1}){
            auto t=e.m->notes[j];float centre=e.centre(j);
            std::cout<<"note="<<j<<" target="<<t.target<<" centre="<<centre<<" frame="<<t.left<<"-"<<t.right<<std::endl;
            CHECK(std::abs(t.target-centre)<.01f);
            CHECK(std::abs(e.box(j).getCentreY()-e.y(centre))<.01f);
        }
        CHECK(std::abs(e.centre(index)-e.centre(index+1))>.6f);
        shot("after-split");
        e.undo.onClick();wait();CHECK(e.m->notes.size()+1==base->notes.size());
        e.redo.onClick();wait();CHECK(*e.m->result==prior);
        MemoryBlock saved;p.getStateInformation(saved);
        p.setStateInformation(saved.getData(),int(saved.getSize()));wait();
        CHECK(*e.m->result==prior);
        std::cout<<"split merge undo redo reload identical samples="<<prior.size()<<std::endl;
        key('0',ctrl|shift);
        Point<float> a{e.x(base->notes[index].left)-3,float(graph.getY()+5)};
        Point<float> b{e.x(base->notes[index+1].right)-4,float(graph.getBottom()-5)};
        e.mouseDown(mouse(a,a));e.mouseDrag(mouse(a,b));shot("marquee");e.mouseUp(mouse(a,b));
        CHECK(e.picked(index)&&e.picked(index+1));
        auto count=e.group.size();CHECK(count>=2);
        tap(e.box(index).getCentre(),ctrl);CHECK(!e.picked(index));
        tap(e.box(index).getCentre(),shift);CHECK(e.group.size()==count);
        auto expected=e.m;
        std::vector<float> snapped;
        for(auto c:e.centres)snapped.push_back(pt_snap(c,p.key,p.mode));
        tap(e.box(index).getCentre(),0,2);
        for(int j:e.group){
            CHECK(e.m->notes[j].target==snapped[j]);
            std::cout<<"snap "<<j<<" -> "<<snapped[j]<<" observed="<<e.centre(j)<<std::endl;
        }
        e.undo.onClick();wait();CHECK(e.m==expected);
        key(KeyPress::upKey);
        for(int j:e.group)CHECK(e.m->notes[j].target==expected->notes[j].target+1);
        e.undo.onClick();wait();CHECK(e.m==expected);
        for(int k:{0,1}){
            e.controls[k].setValue(63,dontSendNotification);e.commit(k);wait();
            for(int j:e.group)CHECK(std::abs((k?e.m->notes[j].flat:e.m->notes[j].strength)-.63f)<.001f);
            e.undo.onClick();wait();CHECK(e.m==expected);
        }
        key('0',ctrl);CHECK(e.span<int(base->curve.size()));shot("fit-selection");
        a=e.box(index).getCentre();b=a+Point<float>(15,0);
        e.mouseDown(mouse(a,a));e.mouseDrag(mouse(a,b));e.mouseUp(mouse(a,b));wait();
        int delta=e.m->notes[index].left-expected->notes[index].left;CHECK(delta!=0);
        for(int j:e.group)CHECK(e.m->notes[j].left-expected->notes[j].left==delta);
        e.undo.onClick();wait();CHECK(e.m==expected);
        key('A',ctrl);CHECK(e.group.size()==base->notes.size());
        key('0',ctrl|shift);shot("all");key(KeyPress::escapeKey);CHECK(!e.chosen());
        auto wheel=[&](int mods,float amount){
            auto pt=graph.getCentre().toFloat();
            MouseWheelDetails w{};w.deltaY=amount;e.mouseWheelMove(mouse(pt,pt,mods),w);
        };
        auto mid=[&]{return e.first+e.span*.5;};
        auto pitch=[&]{return e.top-e.rows*.5f;};
        double time=mid(),note=pitch();
        wheel(ctrl,.37f);CHECK(std::abs(mid()-time)<=1);
        wheel(alt,.22f);CHECK(std::abs(pitch()-note)<.01f);
        int old=e.first;wheel(shift,.1f);CHECK(e.first!=old);
        float oldPitch=e.top;wheel(0,.1f);CHECK(oldPitch!=e.top);
        a=graph.getCentre().toFloat();b=a+Point<float>(144,85);
        int len=e.span,rows=e.rows;
        e.mouseDown(mouse(a,a,ctrl|alt));e.mouseDrag(mouse(a,b,ctrl|alt));e.mouseUp(mouse(a,b,ctrl|alt));
        CHECK(e.span<len&&e.rows<rows);shot("zoom");
        key('0',ctrl|shift);CHECK(e.span==int(e.m->curve.size()));
        std::cout<<"box="<<count<<" move="<<delta<<" snap strength flat select-all escape anchor zoom fit PASS"<<std::endl;

        // 連續播放中變更已修音，等候背景合成再交接，依原曲位置輸出原始取樣。
        auto render=[&](int from,int length,const char* file,bool update){
            pos.frame=int64(std::llround(base->clip->start*48000))+from;
            Audio y(length);MidiBuffer midi;AudioBuffer<float> audio(2,127);
            int switched=-1;double worst=0;unsigned initial=p.revision;
            for(int i=0;i<length;i+=127){
                if(i==127*42&&update){
                    auto notes=e.m->notes;
                    for(auto& t:notes)if(t.left<180&&t.right>100)t.target+=1;
                    CHECK(p.edit(notes));
                }
                int n=std::min(127,length-i);
                audio.setSize(2,n,false,false,true);
                for(int k=0;k<2;++k)std::copy_n(base->clip->raw.data()+from+i,n,audio.getWritePointer(k));
                auto t=std::chrono::steady_clock::now();
                p.processBlock(audio,midi);
                worst=std::max(worst,std::chrono::duration<double,std::micro>(std::chrono::steady_clock::now()-t).count());
                if(switched<0&&p.revision!=initial)switched=i;
                std::copy_n(audio.getReadPointer(0),n,y.data()+i);pos.frame+=n;
                if(update)Thread::sleep(2);
            }
            if(update)CHECK(switched>0&&switched<length-1000);
            wait();
            std::cout<<file<<" switch="<<switched<<" worst_us="<<worst<<std::endl;
            std::ofstream dst(file,std::ios::binary);CHECK(dst.write((const char*)y.data(),length*4));
        };
        render(0,int(prior.size()),"stable.f32",false);
        render(19000,41000,"switch.f32",true);
        e.undo.onClick();wait();
        p.loop=true;p.loopA=146;p.loopB=196;
        render(146*240,48000,"loop.f32",false);
    }
};
int main(int argc,char**argv)try{
    CHECK(argc==2);ScopedJuceInitialiser_GUI init;
    Position head;Processor p;p.setPlayHead(&head);p.prepareToPlay(48000,512);
    MemoryBlock block;CHECK(File::getCurrentWorkingDirectory().getChildFile(argv[1]).loadFileAsData(block));
    p.setStateInformation(block.getData(),int(block.getSize()));
    std::unique_ptr<Panel> panel(static_cast<Panel*>(p.createEditorAndMakeActive()));
    PanelCheck::run(p,*panel,head);p.editorBeingDeleted(panel.get());panel.reset();p.setPlayHead(nullptr);
    std::cout<<"PASS"<<std::endl;return 0;
}catch(const std::exception& e){std::cerr<<"FAIL "<<e.what()<<std::endl;return 1;}
