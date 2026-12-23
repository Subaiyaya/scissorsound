#pragma once
#include "Theme.h"
#include <set>
#include "Save.h"
class Panel final:public AudioProcessorEditor,private Timer {
#if defined(PT_INTERACTION_TEST)
    friend struct PanelCheck;
#endif
    Processor& p;
    Paper paper;
    using Rect=Rectangle<int>;
    static String utf(const char* s){return String::fromUTF8(s);}
    Image frame,plot;
    Rect stage,tools,transport,footer,card,scope;
    bool large=false,layoutEmpty=false,layoutAbout=false,cover=false,layoutCover=false;
    float dpi=1;
    int cursor=-1;
    struct Screen {
        unsigned revision;
        int phase,error,progress,selected,first,span,key,mode;
        bool armed,dry,loop,cut,about,drag;
        String message;
        bool operator==(const Screen&)const=default;
    };
    Screen last{};
    void syncScreen();
    void drawFrame(Graphics&);
    void drawPlot(Graphics&);
    void drawControls(Graphics&);
    void drawCover(Graphics&);
    void drawEmpty(Graphics&);
    void drawHelp(Graphics&);
    void drawDrag(Graphics&);
    void drawMark(Graphics&,Rectangle<float>);
    void motion();
    String message()const;
    bool dry()const{return p.original->get()||p.compare.load();}
    TextButton wet{utf("修音後")},brand{utf("關於")};
    Snapshot m;
    unsigned seen=0;
    Rectangle<int> graph;
    TextButton record{String::fromUTF8("擷取")},ab{String::fromUTF8("按住聽原音")},repeat{String::fromUTF8("循環試聽")},info{String::fromUTF8("說明")},undo{String::fromUTF8("復原")},redo{String::fromUTF8("重做")},
        split{String::fromUTF8("剪刀")},merge{String::fromUTF8("合併右音")},snap{String::fromUTF8("偵測")},tune{String::fromUTF8("一鍵修音全段")},all{String::fromUTF8("全選")},zoomIn{String::fromUTF8("＋")},zoomOut{String::fromUTF8("－")};
    TextButton follow{utf("跟隨")};
    ComboBox root,scale;
    TooltipWindow tooltip{this,450};
    Slider controls[6];
    StringArray names{String::fromUTF8("修音強度"),String::fromUTF8("拉平"),String::fromUTF8("抖音量"),String::fromUTF8("漂移量"),String::fromUTF8("速度"),String::fromUTF8("過渡")};
    std::unique_ptr<FileChooser> chooser;
    int selected=-1,cut=0,first=0,span=1600,rows=11;
    float top=72;
    TextButton exportButton{String::fromUTF8("匯出 WAV")};
    bool about=false,dragging=false;
    float offset=0;
    String status;
    std::set<int> group;
    int axis=0,edge=0,delta=0;
    bool scissors=false,toggleOnRelease=false;
    bool picked(int i)const{return i==selected||group.count(i);}
    int hovered=-1,scrollTicks=0,scrollDirection=0,scrollOffset=0;
    float pointerOffset=0, pitchAnchor=0;
    int anchorDy=0, pending=-1;
    bool fine=false;
#include "Navigation.h"
    float boundedPitch(float amount)const{
        float lo=-127,hi=127;
        for(int i=0;i<int(m->notes.size());++i)if(picked(i)){
            lo=std::max(lo,1.f-m->notes[i].target);
            hi=std::min(hi,127.f-m->notes[i].target);
        }
        return std::clamp(amount,lo,hi);
    }
    // Express each moving boundary as its initial position plus d.
    // Preserve shared boundaries, the clip ends and positive note lengths.
    int boundedTime(int amount)const{
        int lo=-span,hi=span,prev=0,prevMove=0,prevSource=0;
        auto constrain=[&](int source,int at,int moving,int minimum){
            int gap=at-prev;
            int available=std::max(0,gap-std::min(minimum,source-prevSource));
            if(moving>prevMove)lo=std::max(lo,-available);
            if(moving<prevMove)hi=std::min(hi,available);
            if(source==prevSource&&moving!=prevMove)lo=hi=0;
            prev=at;prevMove=moving;prevSource=source;
        };
        int count=int(m->notes.size());
        for(int i=0;i<count;++i){
            auto& t=m->notes[i];
            bool left=picked(i)?edge!=1:i>0&&picked(i-1)&&edge!=-1;
            bool right=picked(i)?edge!=-1:i+1<count&&picked(i+1)&&edge!=1;
            constrain(t.begin,t.left,left,1);
            constrain(t.end,t.right,right,4);
        }
        int end=int(m->curve.size());
        constrain(end,end,0,2);
        return std::clamp(amount,lo,hi);
    }
    bool markedNote(int i)const{
        auto& t=m->notes[i];
        int length=t.right-t.left;
        if(picked(i))length+=edge*delta;
        float ratio=float(length)/std::max(1,t.end-t.begin);
        return std::abs(t.target+(picked(i)?offset:0)-t.center)>3.00001f||ratio<.8f||ratio>1.25f;
    }
    int hotEdge=0,preview=0;
    int hitNote(Point<float> pt,int& side)const{
        side=0;
        if(!m||dry()||about||cover||!graph.toFloat().contains(pt)||p.arm->get()||p.phase!=Processor::ready)return -1;
        for(int i=0;i<int(m->notes.size());++i){
            auto r=box(i);
            if(!r.expanded(1,3).contains(pt))continue;
            if(!scissors&&r.getWidth()>=14&&!(picked(i)&&group.size()>1)){
                float width=std::min(7.f,r.getWidth()*.25f);
                side=pt.x<r.getX()+width?-1:pt.x>r.getRight()-width?1:0;
            }
            return i;
        }
        return -1;
    }
    int frameAt(int px)const{return first+int((px-graph.getX())*double(span)/graph.getWidth());}
    int splitFrame(const PTNote& t,int at)const{
        int k=roundToInt(t.begin+(at-t.left)*double(t.end-t.begin)/(t.right-t.left));
        return k<t.begin+4||k>t.end-4||at<t.left+4||at>t.right-4?-1:k;
    }
    Rect readoutBounds(Rect r)const{
        auto b=Rect(252,28).withCentre({r.getCentreX(),r.getY()-20});
        if(b.getY()<graph.getY())b.setY(r.getBottom()+6);
        return b.constrainedWithin(graph);
    }
    void updateHover(int hit,int side=0,int frame=0){
        if(hovered==hit&&hotEdge==side&&(!scissors||preview==frame))return;
        auto dirty=[&](int i){
            if(i<0||!m||i>=int(m->notes.size()))return;
            auto r=box(i).getSmallestIntegerContainer();
            repaint(r.expanded(6).getUnion(readoutBounds(r)).getIntersection(graph));
        };
        dirty(hovered);hovered=hit;hotEdge=side;preview=frame;dirty(hit);
    }
    void mouseMove(const MouseEvent& e)override{
        int side=0,hit=hitNote(e.position,side);
        setMouseCursor(dry()||!graph.contains(e.getPosition())?MouseCursor::NormalCursor:
            scissors||hit<0?MouseCursor::CrosshairCursor:side?MouseCursor::LeftRightResizeCursor:MouseCursor::PointingHandCursor);
        updateHover(hit,side,frameAt(e.x));
    }
    void mouseExit(const MouseEvent&)override{updateHover(-1);setMouseCursor(MouseCursor::NormalCursor);}
    void extendView(){
        if(!dragging||!(axis&2)||!scrollDirection||!chosen()||++scrollTicks<4)return;
        scrollTicks=0;
        float next=boundedPitch(pointerOffset+scrollOffset+scrollDirection);
        if(next==offset)return;
        scrollOffset+=scrollDirection;offset=next;
        top=std::clamp(top+scrollDirection,float(rows),127.f);
        plot={};repaint(stage);repaint(tools);
    }
    void includeTargets(){
        float lo=127,hi=1;
        for(auto& t:m->notes){lo=std::min(lo,t.target);hi=std::max(hi,t.target);}
        if(lo>=top-rows+1&&hi<=top)return;
        rows=std::clamp(std::max(rows,int(std::ceil(hi)-std::floor(lo))+5),11,127);
        top=std::clamp(int(std::ceil((hi+lo+rows-1)*.5f)),rows,127);
        plot={};
    }
    void setLoop(){
        if(!m||!p.loop)return;
        int a=0,b=int(m->curve.size())-1;
        if(chosen()){
            a=m->notes[selected].left;b=m->notes[selected].right;
            for(int i:group)if(i>=0&&i<int(m->notes.size())){a=std::min(a,m->notes[i].left);b=std::max(b,m->notes[i].right);}
        }
        p.loopA=a;p.loopB=b;
    }
    void clearGroup(){group.clear();selected=-1;}
    void cancelGesture(){
        pending=-1;nav=Nav::idle;marquee={};hovered=-1;scrollOffset=scrollDirection=scrollTicks=0;dragging=false;offset=0;delta=axis=edge=0;scissors=false;plot={};
        repaint(stage);repaint(tools);
    }
    void reportKey(){
        if(dry())return;
        p.key=root.getSelectedItemIndex();p.mode=scale.getSelectedItemIndex();
        p.updateHostDisplay(AudioProcessor::ChangeDetails().withNonParameterStateChanged(true));
    }
    float x(int frame)const{return graph.getX()+(frame-first)*float(graph.getWidth())/span;}
    float y(float midi)const{return graph.getY()+(top-midi+.5f)*graph.getHeight()/rows;}
    float row()const{return float(graph.getHeight())/rows;}
    Rectangle<float> box(int i)const{
        auto& t=m->notes[i];float h=std::min(32.f,.72f*row());
        int a=t.left,b=t.right;
        if(picked(i)){if(edge!=1)a+=delta;if(edge!=-1)b+=delta;}
        return {x(a),y(centre(i)+(picked(i)?offset:0))-h/2,std::max(3.f,x(b)-x(a)-1),h};
    }
    bool chosen()const{return m&&selected>=0&&selected<int(m->notes.size());}
    float get(const PTNote& t,int i)const{
        float v[]={100*t.strength,100*t.flat,100*t.vibrato,100*t.drift,100*t.speed,t.transition};return v[i];
    }
    bool mixed[6]{};
    static Point<int> safeSize(Rect area,int w,int h){
        return {std::max(1000,std::min({2560,w,area.getWidth()-20})),
                std::max(640,std::min({1600,h,area.getHeight()-40}))};
    }
    bool wasAttached=false;
    void parentHierarchyChanged()override{
        AudioProcessorEditor::parentHierarchyChanged();
        if(getPeer())wasAttached=true;
    }
    File preference()const{
        return File::getSpecialLocation(File::userApplicationDataDirectory).getChildFile("ScissorSound/PitchRescuer-size.txt");
    }
    void showSettings(){
        std::fill_n(mixed,6,false);
        if(!m||m->notes.empty())return;
        auto& t=m->notes[chosen()?selected:0];
        for(int i=0;i<6;++i){
            controls[i].setValue(std::round(get(t,i)),dontSendNotification);
            for(int j:group)if(j>=0&&j<int(m->notes.size())&&get(t,i)!=get(m->notes[j],i))mixed[i]=true;
        }
    }
    template<class Fn> void change(Fn fn){
        if(dry()||!m||p.phase!=Processor::ready)return;
        auto notes=m->notes;
        for(int i=0;i<int(notes.size());++i)if(!chosen()||picked(i))fn(notes[i]);
        p.edit(std::move(notes));
    }
    void timerCallback()override{

        if((dry()||p.arm->get())&&(dragging||scissors))cancelGesture();
        scrollSide();extendView();
        if(p.revision!=seen){
            Snapshot next;
            if(p.tryView(next,seen)){
                bool reset=!m||!next||m->clip!=next->clip;
                if(next&&m&&next->notes.size()!=m->notes.size())clearGroup();
                m=std::move(next);measureNotes();
                if(!m){
                    cancelGesture();clearGroup();first=0;span=1600;top=72;rows=11;
                    for(int i=0;i<2;++i)controls[i].setValue(0,dontSendNotification);
                }
                if(reset){cover=about=false;manualView=false;}
                if(m&&reset){
                    cancelGesture();clearGroup();first=0;span=std::max(200,int(m->curve.size()));
                    float lo=127,hi=0;
                    for(auto& t:m->notes){lo=std::min(lo,t.center);hi=std::max(hi,t.center);}
                    rows=std::max(11,int(std::ceil(hi-lo))+7);top=int(std::ceil((lo+hi+rows-1)/2));
                }
                hovered=-1;if(m&&!manualView)includeTargets();
                if(!chosen())clearGroup();
                root.setSelectedId(1+p.key.load(),dontSendNotification);scale.setSelectedId(1+p.mode.load(),dontSendNotification);
                setLoop();showSettings();status={};
                p.updateHostDisplay(AudioProcessor::ChangeDetails().withNonParameterStateChanged(true));
            }
        }
        if(p.stopArm.exchange(false)&&p.arm->get())*p.arm=false;
        syncScreen();
    }
    void exportAudio(){
        if(!m||chooser)return;
        chooser=std::make_unique<FileChooser>(String::fromUTF8("匯出修音結果"),File::getSpecialLocation(File::userDocumentsDirectory).getChildFile(p.getName()+".wav"),"*.wav");
        chooser->launchAsync(FileBrowserComponent::saveMode|FileBrowserComponent::canSelectFiles|FileBrowserComponent::warnAboutOverwriting,
            [this,keep=m](const FileChooser& fc){
                auto file=fc.getResult();
                if(file!=File{}){
                    if(!file.hasFileExtension("wav")&&file.withFileExtension(".wav").exists()){status=String::fromUTF8("同名 WAV 已存在，請另選檔名");chooser.reset();return;}
                    file=file.withFileExtension(".wav");
                    status=pt::saveWav(file,keep->clip->rate,keep->result->data(),int(keep->result->size()))?String::fromUTF8("已匯出 24 位元 WAV"):String::fromUTF8("匯出失敗");
                }
                chooser.reset();
            });
    }
public:
    explicit Panel(Processor& proc):AudioProcessorEditor(proc),p(proc){
        setOpaque(true);setWantsKeyboardFocus(true);setLookAndFeel(&paper);
        for(auto* b:{&record,&ab,&repeat,&info,&undo,&redo,&split,&merge,&snap,&tune,&all,&zoomIn,&zoomOut})addAndMakeVisible(*b);
        addAndMakeVisible(wet);
        addAndMakeVisible(brand);
        brand.setComponentID("brand");brand.setTitle(utf("關於"));
        brand.setMouseCursor(MouseCursor::PointingHandCursor);
        brand.onClick=[this]{cancelGesture();cover=true;syncScreen();};
        for(auto* b:{&record,&ab,&wet,&repeat,&info,&undo,&redo,&split,&merge,&snap,&tune,&all,&zoomIn,&zoomOut,&exportButton}){
            b->setMouseCursor(MouseCursor::PointingHandCursor);
            b->setWantsKeyboardFocus(true);
        }
        auto caption=[](TextButton& b,const char* id,const char* title){
            b.setComponentID(id);b.getProperties().set("caption",utf(title));b.setTitle(utf(title));
        };
        caption(split,"cut","分割");caption(merge,"merge","合併");caption(tune,"apply","套用全部");
        caption(snap,"detect","偵測調性");caption(repeat,"repeat","循環");caption(ab,"dry","原音");
        wet.setComponentID("wet");info.setComponentID("help");undo.setComponentID("undo");redo.setComponentID("redo");
        all.setComponentID("scope");zoomOut.setComponentID("out");zoomIn.setComponentID("in");
        all.setTooltip(utf("按一下回到全段"));
        merge.setTooltip(utf("合併右音"));
        for(int i=0;i<2;++i)controls[i].setTitle(names[i]);
        addAndMakeVisible(root);addAndMakeVisible(scale);
        root.addItemList({"C","C#","D","D#","E","F","F#","G","G#","A","A#","B"},1);
        scale.addItemList({String::fromUTF8("半音階"),String::fromUTF8("大調"),String::fromUTF8("小調")},1);
        root.setSelectedId(1);scale.setSelectedId(1);
        record.onClick=[this]{p.error=0;if(!p.arm->get()){p.progress=0;p.limit=false;p.analysis=0;}*p.arm=!p.arm->get();syncScreen();};
        ab.onStateChange=[this]{p.compare=ab.isDown();};
        ab.onClick=[this]{cancelGesture();*p.original=true;syncScreen();};
        wet.onClick=[this]{*p.original=false;syncScreen();};
        repeat.onClick=[this]{p.loop=!p.loop.load();setLoop();};
        root.onChange=scale.onChange=[this]{reportKey();};
        addChildComponent(exportButton);
        exportButton.onClick=[this]{exportAudio();};
        info.onClick=[this]{if(cover)cover=false;else about=!about;syncScreen();};
        undo.onClick=[this]{if(!dry())p.edit({},-1);};redo.onClick=[this]{if(!dry())p.edit({},1);};
        all.onClick=[this]{clearGroup();setLoop();showSettings();};
        tune.onClick=[this]{
            if(dry())return;
            clearGroup();setLoop();
            float amount=float(controls[0].getValue()*.01);
            if(!amount)amount=.8f;
            change([&](PTNote& t){t.target=pt_snap(t.target,p.key,p.mode);t.strength=amount;});
        };
        snap.onClick=[this]{
            if(dry())return;
            int k=pt_detect_key(m->notes.data(),int(m->notes.size()));
            if(k<0){status=String::fromUTF8("調性不明，請手動選擇");return;}
            root.setSelectedId(k%12+1,dontSendNotification);scale.setSelectedId(k/12+2,dontSendNotification);
            reportKey();status=String::fromUTF8("已推估調性，可手動調整");
        };
        split.onClick=[this]{if(!dry())scissors=!scissors;};
        merge.onClick=[this]{
            if(dry()||!chosen()||selected+1>=int(m->notes.size()))return;
            auto n=m->notes;n[selected].end=n[selected+1].end;n[selected].right=n[selected+1].right;group.clear();n.erase(n.begin()+selected+1);updateCentre(n[selected]);p.edit(std::move(n),2);
        };
        addAndMakeVisible(follow);follow.setClickingTogglesState(true);follow.setToggleState(true,dontSendNotification);
        follow.setTooltip(utf("播放頭離開畫面時自動翻頁"));follow.onClick=[this]{followPaused=false;};
        zoomIn.onClick=[this]{zoomButton(std::max(50,span/2));};
        zoomOut.onClick=[this]{if(m)zoomButton(std::min(int(m->curve.size()),span*2));};
        for(int i=0;i<6;++i){
            auto& s=controls[i];addAndMakeVisible(s);
            s.setSliderStyle(Slider::LinearHorizontal);s.setTextBoxStyle(Slider::NoTextBox,false,0,0);
            s.setRange(0,i==5?120:(i==2||i==3)?200:100,1);
            s.setValue(i==2||i==3?100:i==4?70:i==5?25:0,dontSendNotification);
            s.onValueChange=[this,i]{mixed[i]=false;repaint(footer);if(!controls[i].isMouseButtonDown())commit(i);};
            s.onDragEnd=[this,i]{commit(i);};
        }
        tooltip.setLookAndFeel(&paper);
        root.setTooltip(utf("選擇主音"));scale.setTooltip(utf("選擇音階"));
        for(auto* child:getChildren())if(auto* b=dynamic_cast<Button*>(child))
            if(b->getTooltip().isEmpty())b->setTooltip(b->getTitle().isNotEmpty()?b->getTitle():b->getButtonText());
        brand.setTooltip(utf("查看製作與授權資訊"));all.setTooltip(utf("清除選取，調整全段"));
        for(int i=0;i<6;++i)controls[i].setTooltip(names[i]+(i==5?" ms":" %"));
        setResizable(true,false);setResizeLimits(1000,640,2560,1600);auto size=Point<int>(1280,800);
        if(auto* display=Desktop::getInstance().getDisplays().getPrimaryDisplay()){
            auto saved=Rect::fromString(preference().loadFileAsString());
            size=safeSize(display->userArea,saved.isEmpty()?1280:saved.getWidth(),saved.isEmpty()?800:saved.getHeight());
        }
        setSize(size.x,size.y);
        timerCallback();startTimerHz(60);
    }
    ~Panel()override{
        if(wasAttached||getPeer()){
            auto file=preference();file.getParentDirectory().createDirectory();
            file.replaceWithText(getLocalBounds().toString());
        }
        stopTimer();p.loop=false;p.compare=false;setLookAndFeel(nullptr);}
    void commit(int i){
        float v=float(controls[i].getValue());
        change([&](PTNote& t){float* f[]={&t.strength,&t.flat,&t.vibrato,&t.drift,&t.speed,&t.transition};*f[i]=i==5?v:v/100;});
    }
    void resized()override;
    bool keyPressed(const KeyPress& key)override{
        if((cover||about)&&key==KeyPress::escapeKey){info.onClick();return true;}
        int k=key.getKeyCode();
        auto mods=key.getModifiers();
        bool ctrl=mods.isCtrlDown(), shift=mods.isShiftDown();
        if(k==KeyPress::escapeKey&&(dragging||pending>=0)){
            cancelGesture();horizontalScroll=0;toggleOnRelease=false;
            selection();return true;
        }
        bool history=ctrl&&(k=='Z'||k=='Y');
        if(cover||about||!m||dry()||p.arm->get()||p.phase!=Processor::ready||dragging)return history;
        if(history){
            if(k=='Y'||shift)redo.onClick();else undo.onClick();
            return true;
        }
        if(ctrl&&k=='0'){fit(!shift);return true;}
        if(ctrl&&k=='A'&&!m->notes.empty()){
            cancelGesture();clearGroup();selected=0;
            for(int i=0;i<int(m->notes.size());++i)group.insert(i);
            selection();return true;
        }
        if((k==KeyPress::upKey||k==KeyPress::downKey)&&chosen()){
            float step=boundedPitch((k==KeyPress::upKey?1.f:-1.f)*(ctrl?12.f:shift?.1f:1.f));
            if(step!=0)change([=](PTNote& t){t.target+=step;});
            return true;
        }
        if(ctrl||mods.isAltDown())return false;
        if(k==KeyPress::escapeKey){
            if(scissors)scissors=false;
            else {cancelGesture();clearGroup();}
            selection();return true;
        }
        if(k=='S'){split.onClick();selection();return true;}
        if(k=='M'&&chosen()){merge.onClick();return true;}
        if(k==KeyPress::returnKey&&chosen()){snapPicked();return true;}
        if((k==KeyPress::leftKey||k==KeyPress::rightKey)&&!m->notes.empty()){
            selected=std::clamp(selected+(k==KeyPress::leftKey?-1:1),0,int(m->notes.size())-1);
            group.clear();auto& t=m->notes[selected];
            if(!graph.toFloat().contains(box(selected)))
                view((t.left+t.right-span)/2,span,centre(selected)+rows*.5f,rows);
            selection();return true;
        }
        return false;
    }
    void mouseDown(const MouseEvent& e)override{
        horizontalScroll=0;startFirst=first;pending=-1;nav=Nav::idle;marquee={};toggleOnRelease=false;
        if(!cover&&!about&&m&&e.y>=graph.getBottom()&&e.y<graph.getBottom()+44&&graph.getHorizontalRange().contains(e.x)){
            beginNav(Nav::overview,e.getPosition());navigate(e.getPosition());return;
        }
        if(cover||about||!m)return;
        if(e.getNumberOfClicks()==2&&stage.contains(e.getPosition())&&e.x<graph.getX()){fit(false);return;}
        if(!graph.contains(e.getPosition()))return;
        if(isShowing())grabKeyboardFocus();
        if(e.mods.isCtrlDown()&&e.mods.isAltDown()){beginNav(Nav::zoom,e.getPosition());return;}
        if(e.mods.isMiddleButtonDown()||(e.mods.isCtrlDown()&&e.mods.isShiftDown())){setMouseCursor(MouseCursor::DraggingHandCursor);beginNav(Nav::pan,e.getPosition());return;}
        if(dry()||p.phase!=Processor::ready||p.arm->get())return;
        updateHover(-1);scrollOffset=scrollDirection=scrollTicks=0;
        int hit=-1;offset=0;delta=0;axis=edge=0;dragging=false;
        cut=frameAt(e.x);
        hit=hitNote(e.position,edge);
        if(hit<0){
            if(e.mods.isCtrlDown()&&!chosen()){beginNav(Nav::pan,e.getPosition());return;}
            beginNav(Nav::box,e.getPosition());marquee={};originalGroup.clear();
            if((e.mods.isCtrlDown()||e.mods.isShiftDown())&&chosen()){
                originalGroup=group;originalGroup.insert(selected);
            }else clearGroup();
            selection();return;
        }
        fine=e.mods.isShiftDown();anchorDy=0;pitchAnchor=pointerOffset=0;
        if(fine&&!scissors&&e.getNumberOfClicks()!=2){
            pending=hit;edge=0;return;
        }
        if(e.mods.isCtrlDown()&&chosen()&&e.getNumberOfClicks()!=2){
            group.insert(selected);
            toggleOnRelease=group.count(hit)!=0;
            group.insert(hit);
        }else if(!picked(hit))group.clear();
        selected=hit;status={};setLoop();showSettings();
        auto t=m->notes[hit];
        if(scissors){
            auto n=m->notes;
            int k=splitFrame(t,cut);
            if(k<0){
                status=String::fromUTF8("切點距兩端需至少 20 ms，請先放大");return;
            }
            n[hit].end=k;n[hit].right=cut;t.begin=k;t.left=cut;
            updateCentre(n[hit]);updateCentre(t);n.insert(n.begin()+hit+1,t);scissors=false;clearGroup();p.edit(std::move(n),2);return;
        }
        if(e.getNumberOfClicks()==2){
            snapPicked();
            return;
        }

        if(group.size()>1)edge=0;
        if(edge)group.clear();
        dragging=true;plot={};repaint(stage);repaint(tools);repaint(transport);
    }

    Rect dragArea()const{
        Rect r;
        for(int i=0;i<int(m->notes.size());++i)if(picked(i)){
            auto bounds=box(i).getSmallestIntegerContainer().expanded(6);
            r=r.getUnion({bounds.getX(),graph.getY(),bounds.getWidth(),graph.getHeight()});
        }
        return r.expanded(260,0).getIntersection(graph);
    }
    void mouseDrag(const MouseEvent& e)override{
        if(cursor>=0)followPaused=true;
        dragPointer=e.getPosition();lastDx=e.getDistanceFromDragStartX();
        horizontalScroll=e.x<=graph.getX()+12?-1:e.x>=graph.getRight()-12?1:0;
        if(nav!=Nav::idle){navigate(e.getPosition());return;}
        if(dry()){cancelGesture();return;}
        if(pending>=0){
            if(e.position.getDistanceFrom(e.mouseDownPosition)<3.f)return;
            if(!picked(pending))group.clear();
            selected=pending;pending=-1;dragging=true;axis=2;selection();
        }
        if(!dragging||!chosen())return;
        auto oldArea=dragArea();
        int dx=e.getDistanceFromDragStartX(),dy=e.getDistanceFromDragStartY();
        if(!axis&&std::max(std::abs(dx),std::abs(dy))>=3)
            axis=edge?1:e.mods.isAltDown()?3:std::abs(dx)>std::abs(dy)?1:2;
        if(axis&1)delta=boundedTime(first-startFirst+int(std::round(dx*double(span)/graph.getWidth())));
        if(axis&2){
            if(fine!=e.mods.isShiftDown()){
                fine=e.mods.isShiftDown();pitchAnchor=pointerOffset;anchorDy=dy;
            }
            float d=(anchorDy-dy)/row();
            pointerOffset=pitchAnchor+(fine?d*.1f:std::round(d));
            offset=boundedPitch(pointerOffset+scrollOffset);
            scrollDirection=e.y<graph.getY()+4?1:e.y>=graph.getBottom()-4?-1:0;
        }
        repaint(oldArea.getUnion(dragArea()));repaint(tools);
    }
    void mouseUp(const MouseEvent& event)override{
        horizontalScroll=0;
        if(nav!=Nav::idle){nav=Nav::idle;marquee={};mouseMove(event);repaint(stage);return;}
        if(pending>=0){
            if(chosen())group.insert(selected);
            if(group.erase(pending))selected=group.empty()?-1:*group.begin();
            else {selected=pending;group.insert(selected);}
            pending=-1;selection();return;
        }
        if(toggleOnRelease&&dragging&&!event.mouseWasDraggedSinceMouseDown()&&chosen()){
            group.erase(selected);selected=group.empty()?-1:*group.begin();selection();
        }
        toggleOnRelease=false;
        if(!dry()&&dragging&&chosen()&&(offset!=0||delta!=0)){
            auto n=m->notes;
            for(int i=0;i<int(n.size());++i)if(picked(i)){
                auto& t=n[i];t.target+=offset;
                if(edge!=1)t.left+=delta;
                if(edge!=-1)t.right+=delta;
            }
            for(int i=1;i<int(n.size());++i){
                if(picked(i-1)&&!picked(i))n[i].left+=n[i-1].right-m->notes[i-1].right;
                else if(picked(i)&&!picked(i-1))n[i-1].right+=n[i].left-m->notes[i].left;
            }
            p.edit(std::move(n));
        }
        scrollDirection=scrollOffset=0;dragging=false;offset=0;delta=0;edge=0;plot={};repaint(stage);repaint(tools);repaint(transport);
    }
    void mouseWheelMove(const MouseEvent& e,const MouseWheelDetails& d)override{
        if(cover||about||!graph.contains(e.getPosition())||!m)return;
        float wheel=d.deltaY!=0?d.deltaY:d.deltaX;
        if(e.mods.isCtrlDown()||e.mods.isAltDown()){
            beginNav(Nav::zoom,e.getPosition());
            bool horizontal=e.mods.isCtrlDown();
            zoomAt(anchor,horizontal?wheel*1.6f:0,horizontal?0:wheel*1.6f);nav=Nav::idle;
        }else if(e.mods.isShiftDown()||d.deltaX!=0)view(first-roundToInt((d.deltaX+d.deltaY)*span*.4),span,top,rows);
        else view(first,span,top+wheel*rows*.55f,rows);
    }
    void paint(Graphics&)override;
};
#include "Layout.h"
#include "Paint.h"
