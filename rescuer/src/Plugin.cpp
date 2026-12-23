// SPDX-License-Identifier: AGPL-3.0-only
#include <juce_audio_processors/juce_audio_processors.h>
#include <juce_audio_formats/juce_audio_formats.h>
#include "pt.h"
#include "PitchUtils.h"
#include <mutex>
#include <thread>
#include <vector>
#include <cmath>
#include <atomic>
#include <memory>
using namespace juce;
using Audio=std::vector<float>;
using Notes=std::vector<PTNote>;
using Engine=std::unique_ptr<PTCore,decltype(&pt_destroy)>;
struct Clip {
    int rate=0;
    double start=0;
    Audio raw,f0;
    std::vector<std::pair<int,int>> regions;
    std::vector<std::pair<float,float>> peaks;
    void overview(){
        peaks.clear();
        for(size_t i=0;i<raw.size();i+=1024){
            auto r=std::minmax_element(raw.begin()+i,raw.begin()+std::min(i+1024,raw.size()));
            peaks.emplace_back(*r.first,*r.second);
        }
    }
};
struct Mix {
    std::shared_ptr<const Clip> clip;
    Audio curve;
    std::shared_ptr<const Audio> result,previous;
    unsigned serial=0,prior=0;
    Notes notes;
    bool changed=false;
};
using Snapshot=std::shared_ptr<const Mix>;
static_assert(std::atomic<Mix*>::is_always_lock_free && std::atomic<int>::is_always_lock_free);
class Processor final:public AudioProcessor {
public:
    AudioParameterBool *arm,*original,*automatic;
    enum Phase { ready, recording, received, rendering, editing };
    std::atomic<int> phase{ready},progress{0},error{0},playMs{-1};
    std::atomic<bool> compare{false},stopArm{false};
    std::atomic<bool> limit{false};
    std::atomic<int> analysis{0};
    std::atomic<unsigned> revision{0};
    std::atomic<int> key{0},mode{0},loopA{0},loopB{0};
    std::atomic<bool> loop{false};
    Processor():AudioProcessor(BusesProperties().withInput("In",AudioChannelSet::stereo(),true)
                         .withOutput("Out",AudioChannelSet::stereo(),true)){
        addParameter(arm=new AudioParameterBool({"capture",1},"Capture",false));
        addParameter(original=new AudioParameterBool({"original",1},"Original",false));
        addParameter(automatic=new AudioParameterBool({"auto",1},"Auto",false));
        worker=std::thread([this]{
            while(!quit){
                if(phase==received||phase==editing){
                    std::lock_guard lock(mutex);
                    try{
                        if(phase==received){
                            phase=rendering;
                            commitCapture();
                        }else if(phase==editing){
                            phase=rendering;
                            render(pending,action);
                        }
                    }catch(...){error=PT_MEMORY;}
                    if(phase==rendering)phase=ready;
                }
                std::this_thread::sleep_for(std::chrono::milliseconds(10));
            }
        });
    }
    ~Processor()override{quit=true;if(worker.joinable())worker.join();}
    const String getName()const override{return String::fromUTF8(JucePlugin_Name);}
    bool acceptsMidi()const override{return false;}
    bool producesMidi()const override{return false;}
    double getTailLengthSeconds()const override{return 0;}
    bool hasEditor()const override{return true;}
    AudioProcessorEditor* createEditor()override;
    int getNumPrograms()override{return 1;}
    int getCurrentProgram()override{return 0;}
    void setCurrentProgram(int)override{}
    const String getProgramName(int)override{return {};}
    void changeProgramName(int,const String&)override{}
    bool isBusesLayoutSupported(const BusesLayout& l)const override{
        auto in=l.getMainInputChannelSet();
        return (in==AudioChannelSet::mono()||in==AudioChannelSet::stereo())&&in==l.getMainOutputChannelSet();
    }
    void prepareToPlay(double sr,int)override{
        std::lock_guard lock(mutex);
        if(phase==recording){stopArm=true;phase=received;}
        // 主機重設取樣率時保留尚待分析的舊緩衝，仍由工作執行緒處理。
        if(phase==received&&!sealed)sealed=std::move(buffer);
        rate=int(std::round(sr));
        capacity=rate>=22050&&rate<=96000?rate*600:0;
        buffer.reset(capacity?new float[capacity]:nullptr);
        gain=0;latched=false;playingSerial=0;fadeLeft=0;
    }
    void releaseResources()override{if(phase==recording){stopArm=true;phase=received;}}
    void processBlock(AudioBuffer<float>& b,MidiBuffer&)override{
        ScopedNoDenormals guard;
        const int n=b.getNumSamples(),ch=b.getNumChannels();
        if(!ch||!n||!rate)return;
        auto* head=getPlayHead();
        auto pos=head?head->getPosition():Optional<AudioPlayHead::PositionInfo>{};
        bool playing=pos&&pos->getIsPlaying();
        auto time=pos?pos->getTimeInSamples():Optional<int64>{};
        bool armed=arm->get();
        if(!armed)latched=false;
        if(armed&&!latched&&playing&&phase==ready){
            if(!time||!buffer){error=6;return;}
            int idle=ready;
            if(phase.compare_exchange_strong(idle,recording)){
                latched=true;filled=0;recordRate=rate;origin=double(*time)/rate;error=0;limit=false;analysis=0;
                // 快照在 recording 期間不會換手。整條時間軸最多十分鐘，前後都可補錄。
                available=capacity;
                if(auto* m=current.load()){
                    auto& c=*m->clip;
                    const double d=origin-c.start;
                    if(c.rate!=rate){error=8;available=0;}
                    else if(d<0 && -d*rate+c.raw.size()>capacity+.5)available=0;
                    else if(d>0)available=std::max(0,capacity-int(std::min(double(capacity),std::round(d*rate))));
                    if(!available){if(!error)error=9;stopArm=true;phase=ready;return;}
                }
            }
        }
        if(phase==recording){
            if(!armed||!playing||!time||std::abs(double(*time)-origin*rate-filled)>1){
                stopArm=true;phase=received;
            }else{
                const int count=std::min(n,available-filled);
                auto x=b.getReadPointer(0),z=b.getReadPointer(ch-1);
                for(int i=0;i<count;++i)buffer[filled++]=.5f*(x[i]+z[i]);
                progress=int(filled*1000LL/rate);
                if(filled==available){limit=true;stopArm=true;phase=received;}
            }
            gain=0;return;
        }
        readers.fetch_add(1);
        const Mix* m=current.load();
        if(m&&time&&playing){
            auto& c=*m->clip;
            const auto& result=*m->result;
            const auto fadeLength=std::max(2,rate/1000);
            const Mix* prior=priorView.load();
            double start=rate==c.rate?double(*time)-std::round(c.start*rate):(double(*time)/rate-c.start)*c.rate;
            const double a=loopA.load()*(c.rate/200.),z=loopB.load()*(c.rate/200.);
            bool repeat=loop&&!isNonRealtime()&&z>a&&z<=c.raw.size()+c.rate/200.;
            if(repeat)start=a+std::fmod(std::fmod(start-a,z-a)+z-a,z-a);
            playMs=int(std::clamp(start*1000/c.rate,-1.,601000.));
            const float goal=(!original->get()&&!compare&&m->changed)?1.f:0.f;
            if(playingSerial!=m->serial){
                fadeLeft=fadeWait=0;
                if(!isNonRealtime()&&prior&&playingSerial==prior->serial&&prior->clip==m->clip
                   &&prior->result!=m->result&&start>=0&&start<result.size()&&!repeat&&!original->get()){
                    fadeWait=handoff(*prior->result,result,int(start),std::max(2,c.rate/1000),c.rate)*rate/c.rate;
                    fadeLeft=fadeLength;
                }
                if(!playingSerial||fadeLeft)gain=goal;
                playingSerial=m->serial;
            }
            if(isNonRealtime()||!prior||prior->clip!=m->clip||prior->serial==playingSerial)fadeLeft=0;
            auto rangeAt=[&](double x){return std::lower_bound(c.regions.begin(),c.regions.end(),x,[](const auto& r,double at){return r.second<=at;});};
            auto range=rangeAt(start);
            for(int i=0;i<n;++i){
                gain+=std::clamp(goal-gain,-.01f,.01f);
                double x=start+i*double(c.rate)/rate;
                if(repeat&&x>=z){x=a+std::fmod(x-a,z-a);range=rangeAt(x);}
                while(range!=c.regions.end()&&range->second<=x)++range;
                if(range==c.regions.end()||x<range->first)continue;
                if(x<0||x>=result.size()||(!gain&&!repeat&&!fadeLeft))continue;
                size_t k=size_t(x),j=std::min(k+1,result.size()-1);
                float v=result[k]+float(x-k)*(result[j]-result[k]);
                if(fadeLeft>0){
                    const auto& old=*prior->result;
                    float previous=old[k]+float(x-k)*(old[j]-old[k]);
                    float w=1.f; if(fadeWait>0)--fadeWait;else w=float(--fadeLeft)/(fadeLength-1);
                    v+=w*w*(3-2*w)*(previous-v);
                }
                float blend=(fadeLeft?1.f:gain)*float(std::min({1.,(x-range->first)/(.005*c.rate),(range->second-x)/(.005*c.rate)}));
                if(repeat){
                    float source=c.raw[k]+float(x-k)*(c.raw[j]-c.raw[k]);
                    v=source+blend*(v-source);
                    // 循環端點沿用同一段訊號，以端點差值修正週期跳變，不再週期性靜音。
                    const double seam=std::min(.0015*c.rate,(z-a)/4);
                    if(z-x<=seam&&a>=0&&z<=result.size()){
                        auto loopValue=[&](size_t index){return c.raw[index]+gain*(result[index]-c.raw[index]);};
                        float u=float(1-(z-x)/seam);
                        v+=(loopValue(size_t(a))-loopValue(size_t(z)-1))*u*u*(3-2*u);
                    }
                    for(int h=0;h<ch;++h)b.getWritePointer(h)[i]=v;
                }else for(int h=0;h<ch;++h){float& s=b.getWritePointer(h)[i];s+=blend*(v-s);}
            }
        }else {playMs=-1;playingSerial=0;fadeLeft=0;gain=0;if(playing&&m&&!time)error=6;}
        readers.fetch_sub(1);
    }
    // A successful read may legitimately be an empty project. A busy
    // renderer must leave the last visible snapshot alone until next tick.
    bool tryView(Snapshot& result,unsigned& version){
        std::unique_lock lock(mutex,std::try_to_lock);
        if(!lock)return false;
        result=mix;version=revision.load();return true;
    }
    bool edit(Notes notes,int kind=0){
        std::unique_lock lock(mutex,std::try_to_lock);
        int idle=ready;
        if(!lock||!mix||!phase.compare_exchange_strong(idle,editing))return false;
        pending=std::move(notes);action=kind;error=0;limit=false;analysis=0;
        return true;
    }
    void getStateInformation(MemoryBlock& block)override{
        std::unique_lock lock(mutex);
        // 停止後立刻儲存也需取得本次錄入。不可在持鎖時等待工作執行緒。
        while(phase==received||phase==editing){
            lock.unlock();std::this_thread::sleep_for(std::chrono::milliseconds(1));lock.lock();
        }
        MemoryOutputStream out(block,false);
        out.writeInt(0x50545131);out.writeInt(4);out.writeInt(key);out.writeInt(mode);
        out.writeBool(original->get());out.writeBool(automatic->get());
        if(!mix)return;
        auto& c=*mix->clip;
        out.writeInt(c.rate);out.writeDouble(c.start);out.writeInt(int(c.raw.size()));
        out.write(c.raw.data(),c.raw.size()*4);
        out.writeInt(int(mix->notes.size()));
        for(auto& t:mix->notes){
            out.writeInt(t.begin);out.writeInt(t.end);out.writeInt(t.left);out.writeInt(t.right);
            for(float v:{t.center,t.target,t.flat,t.vibrato,t.drift,t.strength,t.speed,t.transition})out.writeFloat(v);
        }
        saveCache(out,*mix);
    }
    void setStateInformation(const void* data,int bytes)override{
        if(!data||bytes<18)return;
        MemoryInputStream in(data,size_t(bytes),false);
        if(in.readInt()!=0x50545131)return;
        int version=in.readInt();if(version<2||version>4)return;
        int k=in.readInt(),scale=in.readInt();if(k<0||k>11||scale<0||scale>2)return;
        bool dry=in.readBool(),autoTune=in.readBool();
        std::lock_guard lock(mutex);
        int idle=ready;
        if(!phase.compare_exchange_strong(idle,rendering))return;
        try{
            if(bytes==18){
                publish({});pending.clear();undo.clear();redo.clear();
                error=progress=0;playMs=-1;stopArm=false;
            }
            else {
                auto clip=std::make_shared<Clip>();clip->rate=in.readInt();clip->start=in.readDouble();
                int n=in.readInt();
                if(clip->rate<22050||clip->rate>96000||!std::isfinite(clip->start)||std::abs(clip->start)>1e8
                  ||n<clip->rate/10||n>clip->rate*(version==2?60:600)||in.getNumBytesRemaining()<4LL*n+4)throw PT_INVALID;
                clip->raw.resize(n);in.read(clip->raw.data(),4*n);
                int count=in.readInt();
                if(count<0||count>120001||in.getNumBytesRemaining()<48LL*count)throw PT_INVALID;
                Notes restored(count);
                for(auto& t:restored){
                    t.size=sizeof(t);t.begin=in.readInt();t.end=in.readInt();t.left=in.readInt();t.right=in.readInt();
                    for(auto v:{&t.center,&t.target,&t.flat,&t.vibrato,&t.drift,&t.strength,&t.speed,&t.transition})*v=in.readFloat();
                }
                loadCache(in,version,clip,std::move(restored));
            }
            if(!error){undo.clear();redo.clear();limit=false;loop=false;key=k;mode=scale;*original=dry;*automatic=autoTune;*arm=false;}
        }catch(...){error=PT_INVALID;}
        phase=ready;
    }
private:
    int rate=0,recordRate=0,filled=0,action=0;
    float gain=0;double origin=0;bool latched=false;
    unsigned nextSerial=0,playingSerial=0;
    int fadeLeft=0,fadeWait=0;
    int handoff(const Audio& old,const Audio& next,int first,int width,int sr){
        // 在下一個週期找振幅與斜率相近的交接點，避免反相的兩個版本長時間疊加。
        float best=1e30f;int pos=0;
        int count=std::min(sr/90,int(next.size())-first-width-1);
        for(int i=0;i<count;i+=2){
            float cost=0;
            for(int j=0;j<width;j+=3){
                int k=first+i+j;
                float d=old[k]-next[k],s=old[k+1]-next[k+1]-d;
                cost+=d*d+4*s*s;
            }
            if(cost<best){best=cost;pos=i;}
            if(!cost)break;
        }
        return pos;
    }
    std::unique_ptr<float[]> buffer,sealed;
    int capacity=0,available=0;
    std::mutex mutex;
    std::thread worker;
    std::atomic<bool> quit{false};
    std::atomic<int> readers{0};
    std::atomic<const Mix*> current{nullptr},priorView{nullptr};
    Snapshot priorMix;
    Snapshot mix;

    Notes pending;
    std::vector<Snapshot> undo,redo;
    void publish(Snapshot next){
        priorView.store(mix.get());
        current.store(next.get());
        while(readers.load())std::this_thread::yield();
        priorMix=std::move(mix);mix=std::move(next);++revision;
    }
#include "LongSong.h"
};
#include "Editor.h"
AudioProcessorEditor* Processor::createEditor(){return new Panel(*this);}
AudioProcessor* JUCE_CALLTYPE createPluginFilter(){return new Processor();}
