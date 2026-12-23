// SPDX-License-Identifier: AGPL-3.0-only
// 隱藏的 JUCE 外掛主機。只送合成緩衝區，不開音訊裝置、不建立桌面視窗。
#include <juce_audio_processors/juce_audio_processors.h>
#include <fstream>
#include <iostream>
#include <chrono>
#if JUCE_WINDOWS
#ifndef NOMINMAX
 #define NOMINMAX
#endif
 #include <windows.h>
 #include <psapi.h>
#endif
using namespace juce;

struct Timeline final:AudioPlayHead {
    int64 frame=0;
    Optional<PositionInfo> getPosition()const override{
        PositionInfo p;p.setTimeInSamples(frame);p.setTimeInSeconds(frame/48000.);p.setIsPlaying(true);return p;
    }
};

static double memoryMB(bool peak=false){
   #if JUCE_WINDOWS
    PROCESS_MEMORY_COUNTERS pm{};
    if(GetProcessMemoryInfo(GetCurrentProcess(),&pm,sizeof(pm)))
        return double(peak?pm.PeakWorkingSetSize:pm.WorkingSetSize)/1048576.;
   #endif
    return -1;
}

#define REQUIRE(x) do{if(!(x)){log<<"FAIL "<<#x<<" line "<<__LINE__<<std::endl;return 1;}}while(false)

int main(){
    ScopedJuceInitialiser_GUI init;
    auto dir=File::getCurrentWorkingDirectory().getChildFile("out");
    dir.createDirectory();
    std::ofstream log("out/ui.txt");
    Timeline timeline;
    std::unique_ptr<AudioProcessor> processor(createPluginFilter());
    processor->setPlayHead(&timeline);
    processor->prepareToPlay(48000,480);
    log<<"software renderer, working set MiB before UI "<<memoryMB()<<std::endl;
    std::unique_ptr<AudioProcessorEditor> e(processor->createEditorAndMakeActive());
    REQUIRE(e);
    struct Cleanup {
        AudioProcessor& p;AudioProcessorEditor& e;
        ~Cleanup(){p.editorBeingDeleted(&e);p.setPlayHead(nullptr);p.releaseResources();}
    } cleanup{*processor,*e};
    auto poll=[](){Thread::sleep(28);Timer::callPendingTimersSynchronously();};
    auto click=[&](const String& id){
        auto* b=dynamic_cast<TextButton*>(e->findChildWithID(id));
        if(!b||!b->isEnabled()||!b->isVisible()||!b->onClick)return false;
        b->onClick();poll();return true;
    };
    auto capture=[&](String name,int percent){
        for(auto* control:e->getChildren()){
            if(!control->isVisible())continue;
            if(!e->getLocalBounds().contains(control->getBounds())||control->getBounds().isEmpty())return false;
        }
        auto image=e->createComponentSnapshot(e->getLocalBounds(),true,percent*.01f,SoftwareImageType());
        if(image.getWidth()!=e->getWidth()*percent/100||image.getHeight()!=e->getHeight()*percent/100)return false;
        log<<name<<" "<<image.getWidth()<<"x"<<image.getHeight()<<" working set MiB "<<memoryMB()<<std::endl;
        FileOutputStream out(dir.getChildFile("ui-"+name+"-"+String(percent)+".png"));
        out.setPosition(0);out.truncate();
        return PNGImageFormat().writeImageToStream(image,out);
    };
    auto suite=[&](String name){
        for(int width:{1000,1280}){
            e->setSize(width,width==1000?640:800);
            for(int scale:{100,150,200}){
                if(!capture(name+"-"+String(width),scale))return false;
            }
        }
        return true;
    };
    REQUIRE(!e->isShowing());
    REQUIRE(suite("home"));
    REQUIRE(e->findChildWithID("apply")->isVisible()&&!e->findChildWithID("apply")->isEnabled());
    REQUIRE(e->findChildWithID("start")->isVisible());
    REQUIRE(click("brand"));
    REQUIRE(!e->findChildWithID("start")->isVisible());
    REQUIRE(capture("about",100));
    REQUIRE(click("help"));
    REQUIRE(e->findChildWithID("start")->isVisible());
    REQUIRE(click("start"));
    REQUIRE(processor->getParameters()[0]->getValue()>.5f);
    AudioBuffer<float> audio(2,480);MidiBuffer events;
    double phase=0;
    for(int k=0;k<800;++k){
        constexpr int notes[]={64,65,67,69,67,65,64,67,69,71,67,65};
        double frequency=MidiMessage::getMidiNoteInHertz(notes[k/67])+2.6*sin(k*.35)+1.65*cos(k*.15);
        for(int i=0;i<480;++i){
            phase+=MathConstants<double>::twoPi*frequency/48000.;
            float sample=float((.28+.08*sin(k*.89)+.08*cos(k*.17))*sin(phase)*jlimit(0.,1.,std::min((k%67)*.3,(61-k%67)*.3)));
            audio.setSample(0,i,sample);audio.setSample(1,i,sample);
        }
        processor->processBlock(audio,events);timeline.frame+=480;
        if(k==350){poll();REQUIRE(capture("record",100));}
    }
    REQUIRE(click("start"));
    REQUIRE(processor->getParameters()[0]->getValue()<.5f);
    processor->processBlock(audio,events);
    for(int i=0;i<350&&!e->findChildWithID("again");++i)poll();
    REQUIRE(e->findChildWithID("again"));
    REQUIRE(suite("edit"));
    REQUIRE(click("brand")&&click("help"));
    REQUIRE(e->findChildWithID("again")->isVisible()&&e->findChildWithID("apply")->isEnabled());
    REQUIRE(click("dry"));
    REQUIRE(!e->findChildWithID("apply")->isEnabled()&&!e->findChildWithID("cut")->isEnabled());
    REQUIRE(capture("dry",100));
    REQUIRE(click("wet"));
    REQUIRE(e->findChildWithID("apply")->isEnabled());
    REQUIRE(click("help"));
    REQUIRE(capture("help",100));
    REQUIRE(click("help"));
    auto graph=juce::Rectangle<int>::fromString(e->getProperties()["pitchGraph"].toString());
    REQUIRE(graph==juce::Rectangle<int>(92,180,1158,390));
    // 模擬宿主時間，量測快取命中後的完整畫面、部分游標更新，以及拖曳時的畫布。
    for(int scale:{100,150,200}){
        Image surface(Image::RGB,1280*scale/100,800*scale/100,false,SoftwareImageType());
        auto paint=[&](int scope,int x){
            Graphics g(surface);g.addTransform(AffineTransform::scale(scale*.01f));
            if(scope==1){
                RectangleList<int> areas(juce::Rectangle<int>(x-8,148,36,466));
                areas.add({28,616,206,76});g.reduceClipRegion(areas);
            }else if(scope==2)g.reduceClipRegion(28,94,1224,598);
            e->paintEntireComponent(g,true);
        };
        paint(0,0);
        bool held=false;
        Point<float> anchor;
        auto event=[&](float dx){
            return MouseEvent(Desktop::getInstance().getMainMouseSource(),anchor+Point<float>(dx,0),
                ModifierKeys(ModifierKeys::leftButtonModifier),1,0,0,0,0,e.get(),e.get(),
                Time::getCurrentTime(),anchor,Time::getCurrentTime(),1,dx!=0);
        };
        for(int scope=0;scope<3;++scope){
            if(scope==2){
                for(int x=graph.getX()+25;x<graph.getRight()&&!held;x+=3)
                    for(int y=graph.getY();y<graph.getBottom();y+=2){
                        auto c=surface.getPixelAt(x*scale/100,y*scale/100);
                        if(c.getRed()==146&&c.getGreen()==216&&c.getBlue()==204){
                            anchor={float(x),float(y)};held=true;break;
                        }
                    }
                REQUIRE(held);
                e->mouseDown(event(0));poll();paint(scope,0);
                if(scale==100){e->mouseDrag(event(6));REQUIRE(capture("drag",100));}
            }
            std::vector<double> times;
            for(int i=0;i<32;++i){
                if(scope==1){
                    timeline.frame=480*(50+i);
                    audio.clear();processor->processBlock(audio,events);poll();
                }
                if(scope==2)e->mouseDrag(event(float(4+i%8)));
                auto start=std::chrono::steady_clock::now();
                paint(scope,graph.getX()+roundToInt((.50+i*.01)*graph.getWidth()/8.));
                times.push_back(std::chrono::duration<double,std::milli>(std::chrono::steady_clock::now()-start).count());
            }
            std::sort(times.begin(),times.end());
            log<<scale<<"% "<<(scope==0?"full":scope==1?"cursor":"drag")<<" ms median "<<times[16]
               <<" p95 "<<times[30]<<" peak MiB "<<memoryMB(true)<<std::endl;
            if(scope==2){e->mouseDrag(event(0));e->mouseUp(event(0));poll();}
        }
    }
    log<<"ui_probe OK"<<std::endl;
}
