#include <juce_audio_processors/juce_audio_processors.h>
#include <iostream>
#include <cmath>
using namespace juce;
struct ClockHead final:AudioPlayHead{
    int64 pos=0;bool playing=true;double rate=48000;
    Optional<PositionInfo> getPosition() const override {
        PositionInfo p;p.setTimeInSamples(pos);p.setTimeInSeconds(pos/rate);p.setIsPlaying(playing);return p;
    }
};
#define CHECK(x) if(!(x)){std::cerr<<#x<<" failed line "<<__LINE__<<std::endl;return 1;}
int main(int argc,char** argv){
    CHECK(argc==2||argc==3);
    ScopedJuceInitialiser_GUI init;
    VST3PluginFormat format;
    OwnedArray<PluginDescription> list;
    format.findAllTypesForFile(list,File::getCurrentWorkingDirectory().getChildFile(argv[1]).getFullPathName());
    CHECK(list.size()==1);
    ClockHead clock;
    String error;
    auto instance=format.createInstanceFromDescription(*list[0],48000,512,error);
    std::cout<<list[0]->name<<" "<<error<<std::endl;
    CHECK(instance);
    auto& p=*instance;p.setPlayHead(&clock);
    if(const char* output=std::getenv("WAVE_RENDER")){
        File dest=File::getCurrentWorkingDirectory().getChildFile(output);
        MemoryBlock samples;
        p.setNonRealtime(true);p.setRateAndBufferSizeDetails(48000,256);p.prepareToPlay(48000,256);
        AudioBuffer<float> data(jmax(2,p.getTotalNumInputChannels()),256);MidiBuffer midi;
        for(int b=0;b<375;++b){
            for(int j=0;j<256;++j){
                double t=(256*b+j)/48000.;
                float x=float((.5+.4*std::sin(7*t))*(.65*std::sin(1382*t)+.2*std::sin(46000*t)));
                if(j==3&&b%41==0)x=.96f;
                for(int ch=0;ch<data.getNumChannels();++ch)data.setSample(ch,j,x*(ch%2?.85f:1.f));
            }
            p.processBlock(data,midi);clock.pos+=256;
            for(int ch=0;ch<2;++ch)samples.append(data.getReadPointer(ch),256*sizeof(float));
        }
        CHECK(dest.replaceWithData(samples.getData(),samples.getSize()));
        String table;
        for(auto* a:p.getParameters()){
            float initial=a->getValue();
            table<<a->getName(128)<<" "<<String(a->getDefaultValue(),10);
            for(int i=0;i<=10;++i){
                a->setValueNotifyingHost(i*.1f);
                table<<" "<<String(a->getValue(),10)<<":"<<a->getText(i*.1f,64);
            }
            a->setValueNotifyingHost(initial);table<<"\n";
        }
        CHECK(dest.withFileExtension("txt").replaceWithText(table));
        p.releaseResources();p.setPlayHead(nullptr);return 0;
    }
    for(int i=0;i<12;++i){
        std::unique_ptr<AudioProcessorEditor> e(p.createEditorAndMakeActive());
        CHECK(e&&e->getWidth()>0&&e->getHeight()>0);
        p.editorBeingDeleted(e.get());
        if(i==0)std::cout<<"editor "<<e->getWidth()<<" x "<<e->getHeight()<<std::endl;
    }
    for(int sr:{44100,48000,96000}){
        for(int b:{1,32,127,256,512,1024,2048}){
            p.setRateAndBufferSizeDetails(sr,b);p.prepareToPlay(sr,b);
            AudioBuffer<float> data(2,b);MidiBuffer midi;
            for(int i=0;i<b;++i)for(int c=0;c<2;++c)data.setSample(c,i,float(i%13+c)*.025f);
            p.processBlock(data,midi);
            for(int i=0;i<b;++i)for(int c=0;c<2;++c){CHECK(data.getSample(c,i)==float(i%13+c)*.025f);}
            MemoryBlock state;p.getStateInformation(state);CHECK(state.getSize()>0);
            p.setStateInformation(state.getData(),int(state.getSize()));
            p.releaseResources();
        }
    }
    std::cout<<"21 dry/state combinations OK"<<std::endl;
    p.setRateAndBufferSizeDetails(48000,256);p.prepareToPlay(48000,256);
    auto param=[&](String name)->AudioProcessorParameter*{
        for(auto* v:p.getParameters())if(v->getName(64)==name)return v;
        return nullptr;
    };
    auto capture=param("Capture");auto automatic=param("Auto");auto dry=param("Original");
    CHECK(capture&&automatic&&dry);
    clock.pos=60000;
    automatic->setValueNotifyingHost(1);capture->setValueNotifyingHost(1);
    auto run=[&](){
        AudioBuffer<float> data(2,256);MidiBuffer midi;
        for(int i=0;i<256;++i)for(int ch=0;ch<2;++ch)
            data.setSample(ch,i,float(.4*sin((i+clock.pos)*2*MathConstants<double>::pi*225/48000)));
        AudioBuffer<float> src;src.makeCopyOf(data);
        p.processBlock(data,midi);clock.pos+=256;
        double delta=0;
        for(int i=0;i<256;++i)delta+=std::abs(data.getSample(0,i)-src.getSample(0,i));
        return delta;
    };
    for(int i=0;i<188;++i){CHECK(run()==0);}
    capture->setValueNotifyingHost(0);run();
    MemoryBlock full;
    for(int i=0;i<200;++i){
        Thread::sleep(20);p.getStateInformation(full);
        if(full.getSize()>180000)break;
    }
    std::cout<<"state "<<full.getSize()<<std::endl;
    CHECK(full.getSize()>180000);
    clock.pos=72000;double wet=run();CHECK(wet>1);
    dry->setValueNotifyingHost(1);run();clock.pos=72000;CHECK(run()<.001);
    dry->setValueNotifyingHost(0);run();
    p.releaseResources();p.setPlayHead(nullptr);instance.reset();
    auto restored=format.createInstanceFromDescription(*list[0],48000,256,error);
    CHECK(restored);
    auto stateFile=File::getCurrentWorkingDirectory().getChildFile("out/project-state.bin");
    CHECK(stateFile.replaceWithData(full.getData(),full.getSize()));
    MemoryBlock reread;CHECK(stateFile.loadFileAsData(reread)&&reread==full);
    if(argc==3){
        // An archived v2 render of this same 225 Hz synthetic fixture.
        MemoryBlock prior;
        CHECK(File::getCurrentWorkingDirectory().getChildFile(argv[2]).loadFileAsData(prior));
        CHECK(prior.getSize()>180000);
        reread.swapWith(prior);
        std::cout<<"legacy v2 fixture "<<reread.getSize()<<std::endl;
    }
    restored->setStateInformation(reread.getData(),int(reread.getSize()));
    restored->setPlayHead(&clock);restored->prepareToPlay(48000,256);
    AudioBuffer<float> audio(2,256);MidiBuffer midi;
    audio.clear();clock.pos=71744;restored->processBlock(audio,midi);
    audio.clear();clock.pos=72000;restored->processBlock(audio,midi);
    CHECK(audio.getMagnitude(0,256)>.15f);
    // Render the restored edit at the original timeline location, not at
    // the start of a new project. Silence as input makes lost state obvious.
    restored->releaseResources();
    std::vector<float> reference;
    for(int rate:{48000,44100,96000,48000}){
        int block=reference.empty()?256:127;
        clock.rate=rate;
        restored->setNonRealtime(true);
        restored->setRateAndBufferSizeDetails(rate,block);
        restored->prepareToPlay(rate,block);
        clock.pos=rate*5/4-rate/10;
        std::vector<float> bounce;
        const int total=rate*6/5;
        while(int(bounce.size())<total){
            int n=std::min(block,total-int(bounce.size()));
            AudioBuffer<float> out(2,n);out.clear();
            restored->processBlock(out,midi);
            for(int i=0;i<n;++i){
                auto v=out.getSample(0,i);
                CHECK(std::isfinite(v)&&std::abs(v)<1&&v==out.getSample(1,i));
                bounce.push_back(v);
            }
            clock.pos+=n;
        }
        for(int i=0;i<rate/10;++i){CHECK(bounce[i]==0);}
        for(int i=rate*112/100;i<total;++i){CHECK(bounce[i]==0);}
        double energy=0,diff=0;
        int crossings=0;
        for(int i=rate/5;i<rate;++i){
            double sample=bounce[i];
            energy+=sample*sample;
            if(bounce[i-1]<0&&sample>=0)++crossings;
            if(!reference.empty()){
                double pos=double(i)*48000/rate;
                size_t k=size_t(pos);
                auto expected=reference[k]+(pos-k)*(reference[k+1]-reference[k]);
                diff=std::max(diff,std::abs(sample-expected));
            }
        }
        auto rms=std::sqrt(energy/(rate*.8));
        std::cout<<"offline rate="<<rate<<" block="<<block<<" rms="<<rms<<" hz="<<crossings/.8
                 <<" maxDiff="<<diff<<std::endl;
        CHECK(rms>.15&&rms<.4&&std::abs(crossings/.8-220)<2&&diff<.00002);
        if(reference.empty())reference=bounce;
        auto file=File::getCurrentWorkingDirectory().getChildFile("out/offline-"+String(rate)+".f32");
        CHECK(file.replaceWithData(bounce.data(),bounce.size()*sizeof(float)));
        MemoryBlock saved;restored->getStateInformation(saved);
        CHECK(saved.getSize()>180000);
        restored->releaseResources();
    }
    restored->setPlayHead(nullptr);
    std::cout<<"capture/edit/A-B/reopen/rate/offline OK"<<std::endl;
}
