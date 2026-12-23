// SPDX-License-Identifier: AGPL-3.0-only
// 直接測試成品同一個處理器，故意不經裝置或訊號產生器。
#include "../src/Plugin.cpp"
#include <fstream>
#include <iostream>
#include <chrono>
using Clock=std::chrono::steady_clock;
static double ms(Clock::time_point start){return std::chrono::duration<double,std::milli>(Clock::now()-start).count();}
#define VERIFY(x) do{if(!(x))throw std::runtime_error(#x);}while(false)
struct Head:AudioPlayHead{
    int64 pos=0;bool playing=false;
    Optional<PositionInfo> getPosition()const override{
        PositionInfo p;p.setTimeInSamples(pos);p.setIsPlaying(playing);return p;
    }
};
int main(int argc,char**argv) try {
    VERIFY(argc==3);
    ScopedJuceInitialiser_GUI init;
    int sr=std::stoi(argv[2]);
    std::ifstream file(argv[1],std::ios::binary|std::ios::ate);
    int n=int(file.tellg()/4);VERIFY(n==300*sr||n==600*sr);
    Audio data(n);file.seekg(0);VERIFY(file.read((char*)data.data(),n*4));
    Head h;Processor p;p.setPlayHead(&h);p.prepareToPlay(sr,480);
    AudioBuffer<float> block(2,480);MidiBuffer events;
    auto wait=[&]{
        auto start=Clock::now();
        while(p.phase!=Processor::ready){VERIFY(ms(start)<240000);Thread::sleep(1);}
        VERIFY(!p.error);
        Snapshot view;unsigned rev=0;VERIFY(p.tryView(view,rev)&&view);
        return view;
    };
    auto take=[&](int at,int length,float gain){
        h.pos=at;h.playing=true;*p.arm=true;
        for(int i=0;i<length;i+=480){
            for(int k=0;k<480;++k)for(int j=0;j<2;++j)block.setSample(j,k,data[i+k]*gain);
            p.processBlock(block,events);h.pos+=480;
        }
        h.playing=false;*p.arm=false;p.processBlock(block,events);
        auto start=Clock::now();auto v=wait();
        std::cout<<"rate="<<sr<<" at="<<at<<" length="<<length<<" analysis_ms="<<ms(start)
            <<" notes="<<v->notes.size()<<" limit="<<p.limit.load()<<std::endl;
        return v;
    };
    auto chorus=take(50*sr,5*sr,1);
    auto both=take(4*sr,6*sr,.7f);
    VERIFY(both->clip->regions.size()==2&&both->clip->start==4);
    VERIFY(std::equal(chorus->clip->raw.begin(),chorus->clip->raw.end(),both->clip->raw.begin()+46*sr));
    auto pair=both->notes;
    pair[0].target+=1;pair[0].flat=.65f;pair[0].strength=.54f;
    VERIFY(p.edit(pair));auto changed=wait();VERIFY(changed->changed);
    h.playing=true;h.pos=24*sr;
    for(int j=0;j<2;++j)std::copy_n(data.begin()+sr,480,block.getWritePointer(j));
    p.processBlock(block,events);
    VERIFY(std::equal(data.begin()+sr,data.begin()+sr+480,block.getReadPointer(0)));
    std::cout<<"out_of_order gap passthrough exact"<<std::endl;
    auto full=take(0,n,1);VERIFY(p.limit==(n==600*sr));
    VERIFY(data==full->clip->raw);
    auto notes=full->notes;
    int split=-1;
    for(int i=0;i<int(notes.size());++i)if(notes[i].end-notes[i].begin>18){split=i;break;}
    VERIFY(split>=0);
    auto t=notes[split];int mid=(t.begin+t.end)/2;
    notes[split].end=mid;notes[split].right=mid+2;
    notes[split].target+=1;notes[split].flat=.6f;notes[split].strength=.77f;
    t.begin=mid;t.left=mid+2;notes.insert(notes.begin()+split+1,t);
    notes.back().target-=1;notes.back().flat=.25f;
    // 將切入點刻意放在有修音的長音正中間，驗證被切開的保留端。
    auto crossing=std::find_if(notes.begin(),notes.end(),[&](auto& v){
        return v.left>=(n/2-10*sr)*200LL/sr && v.right-v.left>=12;
    });
    VERIFY(crossing!=notes.end());
    crossing->flat=.44f;crossing->strength=.64f;crossing->target+=1.5f;
    int boundary=(crossing->left+crossing->right)/2;
    int at=int(int64_t(boundary)*sr/200),end=at+20*sr;
    VERIFY(p.edit(notes));auto edited=wait();VERIFY(edited->changed);
    auto replaced=take(at,20*sr,.5f);
    VERIFY(std::equal(edited->result->begin(),edited->result->begin()+at,replaced->result->begin()));
    VERIFY(std::equal(edited->result->begin()+end,edited->result->end(),replaced->result->begin()+end));
    VERIFY(std::equal(data.begin(),data.begin()+at,replaced->clip->raw.begin()));
    VERIFY(std::equal(data.begin()+end,data.end(),replaced->clip->raw.begin()+end));
    VERIFY(std::memcmp(&notes[split],&replaced->notes[split],sizeof(PTNote)*2)==0);
    VERIFY(std::memcmp(&notes.back(),&replaced->notes.back(),sizeof(PTNote))==0);
    auto kept=std::find_if(replaced->notes.begin(),replaced->notes.end(),[&](auto& v){return v.left==crossing->left;});
    VERIFY(kept!=replaced->notes.end()&&kept->right==boundary&&kept->target==crossing->target);
    VERIFY(kept->flat==crossing->flat&&kept->strength==crossing->strength);
    std::cout<<"boundary="<<boundary<<" retained="<<kept->left<<".."<<kept->right<<std::endl;
    VERIFY(p.edit({},-1));VERIFY(wait()==edited);
    VERIFY(p.edit({},1));VERIFY(wait()==replaced);
    std::cout<<"undo redo split timing strength flat target exact outside="<<n-20*sr<<std::endl;
    MemoryBlock state;
    auto stamp=Clock::now();p.getStateInformation(state);
    std::cout<<"state="<<state.getSize()<<" save_ms="<<ms(stamp)<<std::endl;
    stamp=Clock::now();p.setStateInformation(state.getData(),int(state.getSize()));
    auto loaded=wait();
    std::cout<<"load_ms="<<ms(stamp)<<std::endl;
    VERIFY(*loaded->result==*replaced->result&&loaded->clip->raw==replaced->clip->raw);
    VERIFY(loaded->notes.size()==replaced->notes.size()&&!memcmp(loaded->notes.data(),replaced->notes.data(),loaded->notes.size()*sizeof(PTNote)));
    std::unique_ptr<AudioProcessorEditor> e(p.createEditorAndMakeActive());
    Image image(Image::RGB,1280,800,false,SoftwareImageType());
    auto click=[&](const char* id){auto b=dynamic_cast<TextButton*>(e->findChildWithID(id));VERIFY(b&&b->isEnabled());b->onClick();};
    {
        std::vector<double> elapsed;
        for(int j=0;j<1000;++j){
            Point<float> pt{float(100+(j*37)%1100),float(200+j%300)};
            MouseEvent ev(Desktop::getInstance().getMainMouseSource(),pt,ModifierKeys(),1,0,0,0,0,e.get(),e.get(),Time::getCurrentTime(),pt,Time::getCurrentTime(),1,false);
            auto now=Clock::now();e->mouseMove(ev);elapsed.push_back(ms(now));
        }
        std::sort(elapsed.begin(),elapsed.end());
        std::cout<<"hover p95="<<elapsed[949]<<std::endl;VERIFY(elapsed[949]<=8);
    }
    for(int step=0;step<2;++step){
        std::vector<double> times;
        for(int i=0;i<40;++i){
            auto start=Clock::now();
            if(step==0)click(i%2?"out":"in");
            else {
                Point<float> pt{float(120+i*25),591};
                MouseEvent ev(Desktop::getInstance().getMainMouseSource(),pt,ModifierKeys(ModifierKeys::leftButtonModifier),1,0,0,0,0,e.get(),e.get(),Time::getCurrentTime(),pt,Time::getCurrentTime(),1,false);
                e->mouseDown(ev);
            }
            Thread::sleep(17);
            double slept=ms(start);start=Clock::now();
            Timer::callPendingTimersSynchronously();
            Graphics g(image);e->paintEntireComponent(g,true);times.push_back(ms(start)+std::max(0.,slept-17));
        }
        std::sort(times.begin(),times.end());
        std::cout<<(step?"scroll":"zoom")<<" ms p50="<<times[20]<<" p95="<<times[37]<<std::endl;
        if(!step)for(int k=0;k<6;++k)click("in");
    }
    p.playMs=-1;Timer::callPendingTimersSynchronously();
    std::vector<double> page;
    for(int j=0;j<40;++j){
        p.playMs=6000*j;Thread::sleep(18);auto now=Clock::now();
        Timer::callPendingTimersSynchronously();Graphics g(image);e->paintEntireComponent(g,true);page.push_back(ms(now));
    }
    std::sort(page.begin(),page.end());std::cout<<"page p95="<<page[37]<<std::endl;VERIFY(page[37]<=25);
    p.editorBeingDeleted(e.get());e.reset();p.setPlayHead(nullptr);std::cout<<"PASS"<<std::endl;
    return 0;
}catch(const std::exception& e){std::cerr<<"FAIL "<<e.what()<<std::endl;return 1;}
