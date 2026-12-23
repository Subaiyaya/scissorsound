#include <juce_audio_processors/juce_audio_processors.h>
#include <iostream>
#include "../src/Save.h"
#include "../src/pt.h"
using namespace juce;
struct Head:AudioPlayHead{
    int64 frame=0;
    Optional<PositionInfo> getPosition()const override{
        PositionInfo p;p.setTimeInSamples(frame);p.setTimeInSeconds(frame/48000.);p.setIsPlaying(true);return p;
    }
};
#define EXPECT(x) if(!(x)){std::cerr<<#x<<" at "<<__LINE__<<std::endl;return 1;}
int main(){
    ScopedJuceInitialiser_GUI init;
    Head head;
    std::unique_ptr<AudioProcessor> p(createPluginFilter());
    p->setPlayHead(&head);p->prepareToPlay(48000,480);
    auto shot=[&](const char* name,int w,int h){
        std::unique_ptr<AudioProcessorEditor> e(p->createEditorAndMakeActive());
        std::cout<<name<<std::endl;if(!e)return false;
        e->setSize(w,h);
        auto image=e->createComponentSnapshot(e->getLocalBounds());
        auto file=File::getCurrentWorkingDirectory().getChildFile("out").getChildFile(name);
        file.getParentDirectory().createDirectory();
        FileOutputStream stream(file);stream.setPosition(0);stream.truncate();
        p->editorBeingDeleted(e.get());
        return PNGImageFormat().writeImageToStream(image,stream);
    };
    MemoryBlock empty;p->getStateInformation(empty);EXPECT(empty.getSize()==18);
    EXPECT(shot("welcome.png",1000,640));
    std::cout<<"capture"<<std::endl;
    p->getParameters()[0]->setValueNotifyingHost(1);
    AudioBuffer<float> data(2,480);MidiBuffer midi;double phi=0;
    for(int k=0;k<400;++k){
        for(int i=0;i<480;++i){
            phi+=MathConstants<double>::twoPi*(220+((k/50)%4)*27+4*sin(k*.34))/48000;
            float s=float(.4*sin(phi)*jlimit(0.,1.,std::min((k%50)*.4,(45-k%50)*.4)));
            for(int c=0;c<2;++c)data.setSample(c,i,s);
        }
        p->processBlock(data,midi);head.frame+=480;
    }
    p->getParameters()[0]->setValueNotifyingHost(0);p->processBlock(data,midi);
    MemoryBlock state;
    for(int k=0;k<200;++k){Thread::sleep(10);p->getStateInformation(state);if(state.getSize()>700000)break;}
    EXPECT(state.getSize()>700000);
    EXPECT(shot("edit.png",1280,800));
    EXPECT(shot("compact.png",1000,640));
    {
        std::unique_ptr<AudioProcessorEditor> e(p->createEditorAndMakeActive());
        EXPECT(e);p->editorBeingDeleted(e.get());
        auto click=[&](String label){
            for(auto* item:e->getChildren())
                if(auto* button=dynamic_cast<TextButton*>(item);button&&button->getButtonText()==label){
                    button->onClick();Thread::sleep(160);return true;
                }
            return false;
        };
        EXPECT(click(String::fromUTF8("一鍵修音全段")));
        MemoryBlock after;p->getStateInformation(after);EXPECT(after!=state);
        EXPECT(click(String::fromUTF8("復原")));
        MemoryBlock before;p->getStateInformation(before);EXPECT(before==state);
        EXPECT(click(String::fromUTF8("重做")));
        MemoryBlock again;p->getStateInformation(again);EXPECT(after==again);
        EXPECT(click(String::fromUTF8("循環試聽")));
        head.frame=246000;data.clear();p->processBlock(data,midi);EXPECT(data.getMagnitude(0,480)>.15f);
        p->setNonRealtime(true);data.clear();p->processBlock(data,midi);EXPECT(data.getMagnitude(0,480)==0);
        p->setNonRealtime(false);EXPECT(click(String::fromUTF8("循環試聽")));
        auto file=File::getCurrentWorkingDirectory().getChildFile("out/export.wav");
        std::vector<float> y;
        for(int k=0;k<400;++k){
            head.frame=480*k;data.clear();p->processBlock(data,midi);
            y.insert(y.end(),data.getReadPointer(0),data.getReadPointer(0)+480);
        }
        EXPECT(pt::saveWav(file,48000,y.data(),int(y.size())));
        std::unique_ptr<AudioFormatReader> rd(WavAudioFormat().createReaderFor(file.createInputStream().release(),true));
        EXPECT(rd&&rd->sampleRate==48000&&rd->bitsPerSample==24&&rd->lengthInSamples==y.size());
        AudioBuffer<float> verify(1,int(y.size()));
        EXPECT(rd->read(&verify,0,int(y.size()),0,true,false));
        EXPECT(verify.getMagnitude(0,verify.getNumSamples())>.2f);
        for(int i=0;i<int(y.size());++i){EXPECT(std::abs(verify.getSample(0,i)-y[i])<.000001f);}
    }
    struct Note {int a,b,l,r;float center,target;};
    auto read=[&](){
        MemoryBlock block;p->getStateInformation(block);
        MemoryInputStream in(block,false);
        in.setPosition(34+192000*4);
        int count=in.readInt();
        std::vector<Note> notes;
        for(int i=0;i<count;++i){
            notes.push_back({in.readInt(),in.readInt(),in.readInt(),in.readInt(),in.readFloat(),in.readFloat()});
            in.skipNextBytes(24);
        }
        return notes;
    };
    for(int test=0;test<21;++test){
        p->setStateInformation(state.getData(),int(state.getSize()));
        std::unique_ptr<AudioProcessorEditor> e(p->createEditorAndMakeActive());
        EXPECT(e);p->editorBeingDeleted(e.get());
        e->setSize(1000,640);
        auto n=read();EXPECT(n.size()==8);
        float lo=127,hi=0;
        for(auto t:n){lo=std::min(lo,t.center);hi=std::max(hi,t.center);}
        int rows=std::max(11,int(std::ceil(hi-lo))+7);
        int top=int(std::ceil((lo+hi+rows-1)/2));
        auto rect=Rectangle<int>::fromString(e->getProperties()["pitchGraph"].toString());
        EXPECT(!rect.isEmpty());
        float row=float(rect.getHeight())/rows;
        auto gesture=[&](int j,int dx,int dy,int edge,int mods=0,int clicks=1){
            auto t=n[j];
            float at=edge<0?t.l+2.f:edge>0?t.r-3.f:(t.r+t.l)*.5f;
            Point<float> start{rect.getX()+at*rect.getWidth()/801,rect.getY()+(top-t.target+.5f)*row};
            auto event=[&](int i,int k){
                return MouseEvent(Desktop::getInstance().getMainMouseSource(),start+Point<float>(float(i),float(k)),
                    ModifierKeys(ModifierKeys::leftButtonModifier|mods),1,0,0,0,0,e.get(),e.get(),Time::getCurrentTime(),
                    start,Time::getCurrentTime(),clicks,i||k);
            };
            e->mouseDown(event(0,0));
            if(dx||dy)e->mouseDrag(event(dx,dy));
            if(test==10){
                auto* original=p->getParameters()[1];
                original->setValueNotifyingHost(1);
                e->mouseDrag(event(dx,dy));
                original->setValueNotifyingHost(0);
            }
            e->mouseUp(event(dx,dy));
        };
        auto action=[&](String name){
            for(auto* item:e->getChildren())if(auto* b=dynamic_cast<TextButton*>(item);b&&b->getButtonText()==name){
                b->onClick();return true;
            }
            return false;
        };
        int dy=-int(std::round(row));
        if(test==0)gesture(2,4,dy,0);
        if(test==1)gesture(2,17,3,0);
        if(test==2)gesture(2,12,0,-1);
        if(test==3)gesture(2,-12,0,1);
        if(test==4)gesture(2,0,0,0,0,2);
        if(test==5){EXPECT(action(String::fromUTF8("剪刀")));gesture(2,0,0,0);}
        if(test==6){gesture(2,0,0,0);EXPECT(action(String::fromUTF8("合併右音")));}
        if(test==7){gesture(1,0,0,0);gesture(3,0,dy,0,ModifierKeys::ctrlModifier);}
        if(test==8)gesture(2,13,dy,0,ModifierKeys::altModifier);
        const int steps[]={5,-5,7,-7,12,-12,24,-24,1,-1};
        if(test>=11&&test<19)
            gesture(2,0,-int(std::round(row*steps[test-11])),0);
        if(test>=19){
            gesture(2,0,0,0);
            EXPECT(e->keyPressed(KeyPress(test==19?KeyPress::upKey:KeyPress::downKey)));
        }
        if(test==10)gesture(2,0,dy,0);
        if(test==9){
            EXPECT(action(String::fromUTF8("按住聽原音")));
            auto* original=p->getParameters()[1];
            EXPECT(original->getValue()>.5f);
            gesture(2,0,dy,0);gesture(2,0,0,0,0,2);gesture(2,12,0,1);
            EXPECT(action(String::fromUTF8("修音後")));
            EXPECT(original->getValue()<.5f);
        }
        Thread::sleep(180);
        auto v=read();
        MemoryBlock modified;p->getStateInformation(modified);
        if(test==9||test==10){EXPECT(modified==state);}
        if(test>=11){EXPECT(v[2].target==n[2].target+steps[test-11]);}
        if(test==11){
            for(int k=0;k<3;++k){Thread::sleep(25);Timer::callPendingTimersSynchronously();}
            float lo2=127,hi2=1;
            for(auto& t:v){lo2=std::min(lo2,t.target);hi2=std::max(hi2,t.target);}
            if(lo2<top-rows+1||hi2>top){
                rows=std::max(rows,int(std::ceil(hi2)-std::floor(lo2))+5);
                top=int(std::ceil((hi2+lo2+rows-1)*.5f));
                row=float(rect.getHeight())/rows;
            }
            Point<float> hover{rect.getX()+(v[2].l+v[2].r)*.5f*rect.getWidth()/801,rect.getY()+(top-v[2].target+.5f)*row};
            auto capture=[&](String name){
                auto img=e->createComponentSnapshot(e->getLocalBounds());
                auto file=File::getCurrentWorkingDirectory().getChildFile("out").getChildFile(name);
                FileOutputStream stream(file);stream.setPosition(0);stream.truncate();
                return PNGImageFormat().writeImageToStream(img,stream);
            };
            EXPECT(capture("shift-mark.png"));
            auto move=MouseEvent(Desktop::getInstance().getMainMouseSource(),hover,ModifierKeys(),0,0,0,0,0,e.get(),e.get(),Time::getCurrentTime(),hover,Time::getCurrentTime(),0,false);
            e->mouseMove(move);
            EXPECT(capture("shift-hover.png"));
            e->mouseExit(move);
            EXPECT(e->keyPressed(KeyPress(KeyPress::upKey)));
            Thread::sleep(160);Timer::callPendingTimersSynchronously();
            auto moved=read();EXPECT(moved[2].target==v[2].target+1);
            EXPECT(action(String::fromUTF8("一鍵修音全段")));
            Thread::sleep(160);
            auto tuned=read();EXPECT(std::abs(tuned[2].target-n[2].target)>4);
        }
        p->setStateInformation(state.getData(),int(state.getSize()));
        p->setStateInformation(modified.getData(),int(modified.getSize()));
        MemoryBlock roundTrip;p->getStateInformation(roundTrip);EXPECT(roundTrip==modified);
        std::cout<<"gesture "<<test<<" notes "<<v.size()<<std::endl;
        EXPECT(v.size()==n.size()+(test==5)-(test==6));
        if(test==0){EXPECT(v[2].target==n[2].target+1&&v[2].l==n[2].l);}
        if(test==1){EXPECT(v[2].target==n[2].target&&v[2].l>n[2].l&&v[2].r-v[2].l==n[2].r-n[2].l);}
        if(test==2){EXPECT(v[2].l>n[2].l&&v[2].r==n[2].r);}
        if(test==3){EXPECT(v[2].l==n[2].l&&v[2].r<n[2].r);}
        if(test==4){EXPECT(v[2].target==std::round(v[2].target)&&v[2].target!=n[2].target);}
        if(test==5){EXPECT(v[2].b==v[3].a&&v[2].r==v[3].l);}
        if(test==6){EXPECT(v[2].b==n[3].b);}
        if(test==7){EXPECT(v[1].target==n[1].target+1&&v[3].target==n[3].target+1&&v[2].target==n[2].target);}
        if(test==8){EXPECT(v[2].l>n[2].l&&v[2].target==n[2].target+1);}
        for(int i=1;i<int(v.size());++i){EXPECT(v[i-1].r<=v[i].l);}
    }
    {
        std::unique_ptr<AudioProcessorEditor> e(p->createEditorAndMakeActive());
        EXPECT(e);p->editorBeingDeleted(e.get());
        auto restore=[&](const MemoryBlock& block){
            p->setStateInformation(block.getData(),int(block.getSize()));
            for(int i=0;i<40;++i){
                Thread::sleep(20);Timer::callPendingTimersSynchronously();
                if(e->findChildWithID(block.getSize()==18?"start":"again"))break;
            }
            MemoryBlock saved;p->getStateInformation(saved);
            return saved==block;
        };
        EXPECT(e->findChildWithID("again"));
        EXPECT(restore(empty));
        EXPECT(e->findChildWithID("start")&&e->findChildWithID("apply")->isVisible()&&!e->findChildWithID("apply")->isEnabled());
        EXPECT(restore(state));
        EXPECT(e->findChildWithID("again")&&e->findChildWithID("apply")->isVisible());
        std::cout<<"open editor: populated/empty/populated OK"<<std::endl;
    }
    p->releaseResources();p->setPlayHead(nullptr);
    std::cout<<"panel OK"<<std::endl;
}
