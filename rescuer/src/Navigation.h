// SPDX-License-Identifier: AGPL-3.0-only
// Panel 內的視窗與選取手勢，座標以 5 ms 音高格與 MIDI 半音表示。
enum class Nav { idle, box, pan, zoom, overview };
Nav nav=Nav::idle;
int baseFirst=0,baseSpan=0,baseRows=0;
float baseTop=0;
bool manualView=false,followPaused=false;
int horizontalScroll=0,startFirst=0,lastDx=0;
Point<int> dragPointer;
void followPosition(int ms){
    if(ms<0){followPaused=false;return;}
    if(!m||!follow.getToggleState()||followPaused||dragging||nav!=Nav::idle)return;
    int at=ms/5;
    if(at>=first&&at<first+span)return;
    int next=std::clamp(at-span/10,0,std::max(0,int(m->curve.size())-span));
    if(first!=next){first=next;plot={};repaint(stage);}
}
void scrollSide(){
    if(!m||!horizontalScroll||(!dragging&&nav!=Nav::box))return;
    int old=first;
    first=std::clamp(first+horizontalScroll*std::max(1,span/120),0,std::max(0,int(m->curve.size())-span));
    if(first==old)return;
    if(nav==Nav::box){
        anchor.x=roundToInt(x(startFirst+roundToInt((anchor.x-graph.getX())*double(span)/graph.getWidth())));
        startFirst=first;navigate(dragPointer);
    }else if(axis&1)delta=boundedTime(first-startFirst+roundToInt(lastDx*double(span)/graph.getWidth()));
    plot={};repaint(stage);
}
void zoomButton(int length){
    if(!m)return;
    int at=chosen()?(m->notes[selected].left+m->notes[selected].right)/2:cursor>=0?cursor/5:first+span/2;
    view(at-length/2,length,top,rows);
}
Point<int> anchor;
Rect marquee;
std::set<int> originalGroup;
std::vector<float> centres;
float centre(int j)const{return centres[j];}
void measureNotes(){
    centres.clear();
    if(m)for(auto& t:m->notes)
        centres.push_back(pt::stableMidi(m->curve,t.left,t.right,t.target));
}
void updateCentre(PTNote& t){
    t.center=pt::stableMidi(m->clip->f0,t.begin,t.end,t.center);
    t.target=pt::stableMidi(m->curve,t.left,t.right,t.target);
}
void selection(){
    plot={};setLoop();showSettings();syncScreen();
    repaint(stage);repaint(tools);repaint(transport);repaint(footer);
}
void view(int start,int length,float high,int height){
    int total=std::max(200,int(m->curve.size()));
    followPaused=cursor>=0;manualView=true;
    span=std::clamp(length,50,total);
    first=std::clamp(start,0,total-span);
    rows=std::clamp(height,5,127);
    top=std::clamp(high,float(rows),127.f);
    plot={};repaint(stage);repaint(transport);
}
void fit(bool selectedOnly){
    if(!m)return;
    if(selectedOnly&&!chosen())selectedOnly=false;
    int l=int(m->curve.size()),r=0;float lo=127,hi=1;
    for(int i=0;i<int(centres.size());++i)if(!selectedOnly||picked(i)){
        l=std::min(l,m->notes[i].left);r=std::max(r,m->notes[i].right);
        lo=std::min(lo,centre(i));hi=std::max(hi,centre(i));
    }
    if(hi<lo){lo=59;hi=67;}
    int margin=std::max(8,(r-l)/15);
    int height=std::max(selectedOnly?6:11,int(std::ceil(hi-lo))+5);
    view(selectedOnly?l-margin:0,selectedOnly?r-l+2*margin:int(m->curve.size()),(hi+lo+height-1)/2,height);
    manualView=selectedOnly;
}
void beginNav(Nav value,Point<int> at){
    nav=value;anchor=at;baseFirst=first;baseSpan=span;baseTop=top;baseRows=rows;
    updateHover(-1);
}
void zoomAt(Point<int> at,float dx,float dy){
    float u=(at.x-graph.getX())/float(graph.getWidth()),v=(at.y-graph.getY())/float(graph.getHeight());
    int width=std::clamp(roundToInt(baseSpan*std::exp(std::clamp(-dx,-6.f,6.f))),50,std::max(200,int(m->curve.size())));
    int height=std::clamp(roundToInt(baseRows*std::exp(std::clamp(-dy,-6.f,6.f))),5,127);
    view(baseFirst+roundToInt(u*(baseSpan-width)),width,baseTop+v*(height-baseRows),height);
}
void navigate(Point<int> pt){
    int dx=pt.x-anchor.x,dy=pt.y-anchor.y;
    if(nav==Nav::pan)view(baseFirst-roundToInt(dx*double(baseSpan)/graph.getWidth()),baseSpan,baseTop+dy*float(baseRows)/graph.getHeight(),baseRows);
    if(nav==Nav::zoom)zoomAt(anchor,dx*.005f,dy*.005f);
    if(nav==Nav::overview){
        int total=int(m->curve.size());
        view(roundToInt((pt.x-graph.getX())*double(total)/graph.getWidth())-span/2,span,top,rows);
    }
    if(nav==Nav::box){
        marquee=Rect(anchor,pt).getIntersection(graph);
        group=originalGroup;selected=-1;
        for(int i=0;i<int(centres.size());++i)if(marquee.toFloat().intersects(box(i))){
            if(!group.erase(i))group.insert(i);
        }
        if(!group.empty())selected=*group.begin();
        selection();
    }
}
void snapPicked(){
    auto next=m->notes;
    for(int i=0;i<int(next.size());++i)if(picked(i)){
        auto& t=next[i];
        // 舊工程切開的兩塊可能帶著相同的來源中心，必須一起重新定錨。
        t.center=pt::stableMidi(m->clip->f0,t.begin,t.end,t.center);
        t.target=pt_snap(centre(i),p.key,p.mode);
    }
    p.edit(std::move(next));
}
