// SPDX-License-Identifier: AGPL-3.0-only
#include <juce_audio_processors/juce_audio_processors.h>
#include "plugin.h"
#include "theme.h"
#include "desk.h"
using namespace juce;
using State = AudioProcessorValueTreeState;

static State::ParameterLayout layout(const ct_param* p,int n) {
    State::ParameterLayout l;
    for(int i=0;i<n;++i) {
        auto& a=p[i];
        ParameterID id(a.id,1);
        if(a.step==1 && a.min_value==0 && a.max_value==1)
            l.add(std::make_unique<AudioParameterBool>(id,String::fromUTF8(a.name),a.default_value!=0));
        else
            l.add(std::make_unique<AudioParameterFloat>(id,String::fromUTF8(a.name),
                NormalisableRange<float>(a.min_value,a.max_value,a.step),a.default_value,
                AudioParameterFloatAttributes().withLabel(String::fromUTF8(a.unit))));
    }
    return l;
}

struct Processor final : AudioProcessor {
    CTCore api;
    String title,role;
    std::vector<CTPreset> presets;
    int count=0;
    std::atomic<int> program{0};
    const ct_param* params;
    void* h;
    State state;
    std::vector<std::atomic<float>*> raw;
    bool ready=false;
    // Meter-only delay. No sample in the processor buffer is changed here.
    std::vector<double> ridePower;
    size_t rideHead=0;
    std::atomic<float> rideChange{0};
    double delayedPower(const AudioBuffer<float>& b,int channels){
        double total=0;
        for(int i=0;i<b.getNumSamples();++i){
            double power=0;
            for(int ch=0;ch<channels;++ch){
                double x=b.getSample(ch,i);power+=x*x;
            }
            total+=ridePower[rideHead];
            ridePower[rideHead]=std::isfinite(power)?power:0.;
            if(++rideHead==ridePower.size())rideHead=0;
        }
        return total;
    }
    static BusesProperties buses(bool keyed) {
        auto b=BusesProperties().withInput("In",AudioChannelSet::stereo(),true)
            .withOutput("Out",AudioChannelSet::stereo(),true);
        return keyed?b.withInput("Sidechain",AudioChannelSet::stereo(),false):b;
    }
    Processor(CTCore a,const char* name,const char* tag,std::vector<CTPreset> ps)
      : AudioProcessor(buses(a.keyed!=nullptr)),api(a),title(String::fromUTF8(name)),
         role(String::fromUTF8(tag)),presets(std::move(ps)),params(api.params(&count)),h(api.create()),
         state(*this,nullptr,"ScissorState",layout(params,count)) {
        if(presets.empty()) presets.push_back({"原始設定",{}});
        for(int i=0;i<count;++i) raw.push_back(state.getRawParameterValue(params[i].id));
        // VST3 hosts can query latency before setupProcessing. Advertise
        // the nominal rate initially; prepareToPlay recomputes at host rate.
        const String toolId(api.code);
        if(h && (toolId=="ride" || toolId=="push" || toolId=="click" || toolId=="room") &&
           api.prepare(h,44100,512,2))setLatencySamples(api.latency(h));
    }
    ~Processor() override { api.destroy(h); }
    bool isBusesLayoutSupported(const BusesLayout& l) const override {
        auto out=l.getMainOutputChannelSet();
        if(l.inputBuses.size()>1 && !l.inputBuses[1].isDisabled() &&
           l.inputBuses[1]!=AudioChannelSet::mono() && l.inputBuses[1]!=AudioChannelSet::stereo()) return false;
        return (out==AudioChannelSet::mono() || out==AudioChannelSet::stereo()) && out==l.getMainInputChannelSet();
    }
    void sync(bool bypass=false) {
        for(int i=0;i<count;++i) api.set(h,i,bypass && params[i].advanced<0 ? 1.f : raw[i]->load());
    }
    void prepareToPlay(double sr,int block) override {
        if(!h) return;
        sync();
        ready=api.prepare(h,sr,jmax(1,block),getTotalNumOutputChannels())!=0;
        setLatencySamples(ready?api.latency(h):0);
        ridePower.assign(String(api.code)=="ride"?getLatencySamples():0,0.);
        rideHead=0;rideChange.store(0);
    }
    void reset() override {
        if(ready)api.reset(h);
        std::fill(ridePower.begin(),ridePower.end(),0.);
        rideHead=0;rideChange.store(0);
    }
    void releaseResources() override { ready=false; }
    void render(AudioBuffer<float>& b,bool bypass) {
        ScopedNoDenormals guard;
        if(!ready || !b.getNumSamples() || b.getNumChannels()<getTotalNumOutputChannels()) return;
        sync(bypass);
        const int main=getTotalNumOutputChannels();
        const double dryPower=ridePower.empty()?0.:delayedPower(b,main);
        float* audio[2]={b.getWritePointer(0),b.getWritePointer(main-1)};
        if(api.keyed && getChannelCountOfBus(true,1)>0 && b.getNumChannels()>main) {
            const float* side[2]={b.getReadPointer(main),b.getReadPointer(jmin(main+1,b.getNumChannels()-1))};
            api.keyed(h,audio,side,b.getNumSamples());
        } else api.process(h,audio,b.getNumSamples());
        if(!ridePower.empty()){
            double wetPower=0;
            for(int ch=0;ch<main;++ch)for(int i=0;i<b.getNumSamples();++i){
                double y=audio[ch][i];wetPower+=y*y;
            }
            float change=dryPower>1.e-16 && wetPower>1.e-16?float(10*std::log10(wetPower/dryPower)):0.f;
            rideChange.store(std::isfinite(change)?change:0.f,std::memory_order_relaxed);
        }
    }
    void processBlock(AudioBuffer<float>& b,MidiBuffer&) override { render(b,false); }
    void processBlockBypassed(AudioBuffer<float>& b,MidiBuffer&) override { render(b,true); }
    AudioProcessorParameter* getBypassParameter() const override { return state.getParameter("bypass"); }
    bool acceptsMidi() const override { return false; }
    bool producesMidi() const override { return false; }
    double getTailLengthSeconds() const override { return 0; }
    const String getName() const override { return title; }
    int getNumPrograms() override { return (int)presets.size(); }
    int getCurrentProgram() override { return program; }
    const String getProgramName(int i) override { return isPositiveAndBelow(i,getNumPrograms())?String::fromUTF8(presets[i].name):String(); }
    void changeProgramName(int,const String&) override {}
    void setCurrentProgram(int i) override {
        if(!isPositiveAndBelow(i,getNumPrograms())) return;
        program=i;
        auto& v=presets[i].values;
        for(int j=0;j<count;++j) if(params[j].advanced>=0) {
            auto* a=state.getParameter(params[j].id);
            a->setValueNotifyingHost(a->convertTo0to1(j<(int)v.size()?v[j]:params[j].default_value));
        }
    }
    void getStateInformation(MemoryBlock& b) override {
        auto tree=state.copyState();
        tree.setProperty("preset",program.load(),nullptr);
        copyXmlToBinary(*tree.createXml(),b);
    }
    void setStateInformation(const void* d,int n) override {
        if(auto xml=getXmlFromBinary(d,n); xml && xml->hasTagName(state.state.getType())) {
            auto tree=ValueTree::fromXml(*xml);
            program=jlimit(0,getNumPrograms()-1,(int)tree.getProperty("preset",0));
            state.replaceState(tree);
        }
    }
    bool hasEditor() const override { return true; }
    AudioProcessorEditor* createEditor() override;
};

struct Editor final : ctart::Desk<Processor> {
    explicit Editor(Processor &owner)
        : Desk(owner, JSON::parse(ctart::zh(themeJSON))["tools"][Identifier(owner.api.code)], owner.api.svg) {}

    float gainReading() const override {
        return art.spec.kind==ctart::Kind::ride?p.rideChange.load(std::memory_order_relaxed):Desk::gainReading();
    }
    void paintMeter(Graphics &g) override {
        using namespace ctart;
        const auto kind = art.spec.kind;
        const bool peak = kind == Kind::push, ride = kind == Kind::ride, glue = kind == Kind::glue,
                   room = kind == Kind::room;
        String heading = zh(art.spec.meter);
        auto setting = [&](int i) { return reading(p.raw[i]->load(), zh(p.params[i].unit), p.params[i].step); };
        String reduction =
            zh("衰減 ") + (levels[0] <= -119.99f && levels[1] <= -119.99f ? zh("—") : db(displayDb)) + " dB";
        String value = zh(p.params[0].name) + "  " + setting(0);
        if (peak) {
            heading = zh("真峰值  ") + db(levels[4], 2) + " dBTP";
            value = zh("上限  ") + setting(1);
        } else if (glue)
            value = reduction;
        else if (ride)
            value = zh("約 ") + db(displayDb) + " dB";
        else if (room)
            value = zh("去回音  ") + setting(0);
        auto key = ride || room ? zh("虛線 原音   /   實線 處理後")
                   : glue       ? zh("輸入與輸出峰值")
                                : zh("亮色為衰減區    ") + reduction;
        captions(g, heading, value, peak ? reduction + zh("    短時 ") + db(levels[3]) + " LUFS" : key, io());

        // Each entry is the last block sampled by the display timer. A block
        // maximum is neither a sample waveform nor a classified mouth noise.
        Graphics::ScopedSaveState save(g);
        g.reduceClipRegion(38, 114, room || art.spec.kind==Kind::click ? 645 : 584, 131);
        auto norm = [](float dbfs) { return jlimit(0.f, 1.f, (dbfs + 60.f) / 60.f); };
        auto curve = [&](bool output, bool dashed) {
            Path line;
            bool start = true;
            for (int i = 0; i < ticks; ++i) {
                auto &s = history[i];
                const float level = output ? s.out : s.in;
                if (level <= -119.99f) {
                    start = true;
                    continue;
                }
                Point<float> pt(40 + i * (room?7.16f:6.48f), 241 - 124 * norm(level));
                if (start)
                    line.startNewSubPath(pt);
                else
                    line.lineTo(pt);
                start = false;
            }
            g.setColour(output ? art.bright : axis);
            if (dashed) {
                const float dashes[] = {6, 4};
                Path dotted;
                PathStrokeType(2).createDashedStroke(dotted, line, dashes, 2);
                g.fillPath(dotted);
            } else
                g.strokePath(line, PathStrokeType(3));
        };
        if (ride || room) {
            curve(false, true);
            curve(true, false);
            return;
        }
        for (int i = 0; i < ticks; ++i) {
            const auto &s = history[i];
            const float x = 40 + i * (glue ? 5.72f : kind==Kind::click?7.12f:6.48f);
            if (peak) {
                if (s.tp <= -119.99f)
                    continue;
                float height = 124 * jlimit(0.f, 1.f, (s.tp + 36.f) / 39.f);
                g.setColour(art.bright);
                g.fillRect(x, 241 - height, 5.f, height);
            } else if (glue) {
                for (int row : {0, 1}) {
                    float height = 28 * norm(row ? s.out : s.in);
                    g.setColour(row ? art.bright : axis);
                    g.fillRect(x, 146 + row * 65 - height, 3.f, height * 2);
                }
            } else if (s.in > -119.99f || s.out > -119.99f) {
                bool attenuated = s.gr > .1f;
                if (attenuated) {
                    g.setColour(art.bright.withAlpha(.18f));
                    g.fillRect(x - 2, 119.f, 7.2f, 120.f);
                    g.setColour(art.bright);
                    g.fillRect(x - 2, 119.f, 7.2f, 2.f);
                }
                float height = 58 * norm(s.in);
                g.setColour(attenuated ? art.bright : axis);
                g.fillRect(x, 179 - height, 2.f, height * 2);
                if (kind == Kind::click && attenuated && (i == 0 || history[i - 1].gr <= .1f)) {
                    Path flag;
                    flag.addTriangle(x, 119.f, x + 13, 125.f, x, 131.f);
                    g.fillPath(flag);
                }
            }
        }
        if (peak) {
            float y = 241 - 124 * (p.raw[1]->load() + 36.f) / 39.f;
            g.setColour(card);
            g.fillRect(39.f, y, 641.f, 2.f);
        } else if (glue) {
            type(g, {550, 134, 64, 24}, zh("原音"), axis, 16, Justification::centredRight);
            type(g, {550, 199, 64, 24}, zh("壓縮後"), art.bright, 16, Justification::centredRight);
        }
    }
};

#if defined(CT_CHECK_LIVE)
#include <iostream>
void rideSignalTest(AudioProcessorEditor& editor){
    auto& e=dynamic_cast<Editor&>(editor);
    if(e.art.spec.kind!=ctart::Kind::ride)return;
    auto& p=e.p;
    const int delay=p.getLatencySamples();
    std::vector<float> input(480000);
    MidiBuffer midi;AudioBuffer<float> block(2,256);
    double worst=0,largest=0,mismatch=0,ref=0;
    for(int b=0;b<1875;++b){
        double dry=0,wet=0;
        for(int i=0;i<256;++i){
            int n=b*256+i;double t=n/48000.;
            float x=float((t<7?.005+.74*std::pow(.5+.5*std::sin(23*t),4):.30)*
                (.81*std::sin(1382*t)+.18*std::sin(2764*t)+.09*std::sin(4146*t)));
            input[n]=x;block.setSample(0,i,x);block.setSample(1,i,x);
            if(n>=delay)dry+=double(input[n-delay])*input[n-delay];
        }
        p.processBlock(block,midi);
        for(int i=0;i<256;++i)wet+=std::pow(double(block.getSample(0,i)),2);
        if(b%6)continue;
        Thread::sleep(32);
        e.timerCallback();
        largest=std::max({largest,std::abs(double(e.held)),std::abs(double(e.displayDb)),std::abs(double(e.peakValue))});
        mismatch=std::max(mismatch,std::abs(double(e.held-e.displayDb)));
        if(b>1700){
            ref=10*std::log10(wet/dry);
            worst=std::max(worst,std::abs(e.displayDb-ref));
        }
    }
    std::cout<<"ride 10s latency="<<delay<<" limit="<<p.raw[1]->load()<<" maximum="<<largest<<" mismatch="<<mismatch<<" reference="<<ref<<" error="<<worst<<std::endl;
    if(largest>p.raw[1]->load()+.00001||mismatch!=0||worst>.5||std::abs(ref)<1)throw std::runtime_error("ride aligned meter");
    p.reset();
}
void exerciseMeter(AudioProcessorEditor& editor){
    auto& e=dynamic_cast<Editor&>(editor);
    auto* param=e.p.getParameters()[0];
    auto v=param->getValue();
    param->setValueNotifyingHost(v<.5f?.9f:.1f);e.timerCallback();
    if(!e.menu.getText().endsWith(ctart::zh("＊")))throw std::runtime_error("preset mark");
    e.menu.setSelectedId(1,sendNotificationSync);e.timerCallback();
    if(e.menu.getText().endsWith(ctart::zh("＊"))||std::abs(param->getValue()-v)>1.e-5f)throw std::runtime_error("preset reset");
    auto k=e.art.spec.kind;
    if(k!=ctart::Kind::glue&&k!=ctart::Kind::ess&&k!=ctart::Kind::push&&k!=ctart::Kind::ride)return;
    // The existing 12 dB pixel fixture requires a range that includes 12 dB.
    auto* range=e.p.getParameters()[1];const float previousRange=range->getValue();
    if(k==ctart::Kind::ride)range->setValueNotifyingHost(1.f);
    double at=Time::getMillisecondCounterHiRes()*.001;
    for(float db:{0.f,3.f,6.f,12.f}){
        e.levels[0]=-18;e.levels[1]=-18-db;e.levels[2]=db;
        e.updateMeter(at+=.11,k==ctart::Kind::ride?-db:db);
        Image im(Image::RGB,720,460,true,SoftwareImageType());{Graphics g(im);e.drawReduction(g);}
        int size=0;
        for(int y=112;y<244;++y)if(im.getPixelAt(635,y)==e.art.bright)++size;
        if(std::abs(size-roundToInt(db*(k==ctart::Kind::ride?2.8f:5.6f)))>2)throw std::runtime_error("meter pixels "+std::to_string(db)+" dB measured "+std::to_string(size));
    }
    e.levels[0]=e.levels[1]=-120;e.levels[2]=0;
    e.updateMeter(at+2,0);
    if(k==ctart::Kind::ride)range->setValueNotifyingHost(previousRange);
    if(e.held||e.peakValue||e.displayDb)throw std::runtime_error("silent meter");
    e.reductionHistory.fill(0);e.lastMeter=at-.44;e.nextNumber=0;
}
#endif
AudioProcessorEditor* Processor::createEditor(){ return new Editor(*this); }
AudioProcessor* ctPlugin(CTCore a,const char* name,const char* role,std::vector<CTPreset> ps) {
    return new Processor(a,name,role,std::move(ps));
}
