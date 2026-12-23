// SPDX-License-Identifier: AGPL-3.0-only
#pragma once
#include "slider.h"
namespace ctart {
inline void gestureTest(Slider& s) {
    struct Counter : Slider::Listener {
        int starts=0, ends=0;
        void sliderValueChanged(Slider*) override {}
        void sliderDragStarted(Slider*) override { ++starts; }
        void sliderDragEnded(Slider*) override { ++ends; }
    } count;
    auto start=s.getValue();
    auto rail=s.getLookAndFeel().getSliderLayout(s).sliderBounds;
    auto pos=Point<float>(s.getPositionOfValue(start),float(rail.getCentreY()));
    auto event=[&](float dx,bool fine=false) {
        return MouseEvent(Desktop::getInstance().getMainMouseSource(),pos.translated(dx,0),
            ModifierKeys(ModifierKeys::leftButtonModifier|(fine?ModifierKeys::shiftModifier:0)),
            1,0,0,0,0,&s,&s,Time::getCurrentTime(),pos,Time::getCurrentTime(),1,dx!=0);
    };
    s.addListener(&count);
    s.mouseDown(event(0));
    bool stable=s.getValue()==start;
    s.mouseUp(event(0));
    s.removeListener(&count);
    if(!stable || count.starts!=1 || count.ends!=1) throw std::runtime_error("B1 grip/gesture");
    s.mouseDoubleClick(event(0));
    if(std::abs(s.getValue()-s.getDoubleClickReturnValue())>1e-4) throw std::runtime_error("B1 reset");
    s.setValue(start,sendNotificationSync);
    auto spin=[&](float ticks,bool shift=false){
        s.mouseWheelMove(event(0,shift),MouseWheelDetails{0,ticks*60.f/256.f,false,true,false});
    };
    auto checkWheel=[&](bool ok,const char* msg){
        if(!ok){s.removeListener(&count);throw std::runtime_error(msg);}
    };
    count.starts=count.ends=0;
    s.addListener(&count);
    auto origin=s.getValue();
    double direction=s.valueToProportionOfLength(origin)>.5?-1.:1.;
    auto expected=s.proportionOfLengthToValue(s.valueToProportionOfLength(origin)+direction*.01);
    spin(float(direction));
    checkWheel(std::abs(s.getValue()-expected)<=s.getInterval()*.501+.00002,"wheel 1% rail");
    checkWheel(count.starts==1&&count.ends==1,"wheel single gesture");
    s.removeListener(&count);s.setValue(start,sendNotificationSync);
    count.starts=count.ends=0;s.addListener(&count);
    for(int i=0;i<3;++i)spin(float(direction)*.25f,true);
    checkWheel(s.getValue()==origin&&!count.starts&&!count.ends,"partial wheel");
    spin(float(direction)*.25f,true);
    checkWheel(std::abs(s.getValue()-origin-direction*s.getInterval())<std::max(.00002,s.getInterval()*.01),"wheel fine");
    checkWheel(count.starts==1&&count.ends==1,"fine gesture");
    s.removeListener(&count);s.setValue(start,sendNotificationSync);
    // The attached parameter clamps values to its original domain. Exercise
    // that binding first, then measure raw speed on an unquantised rail.
    auto& bound=dynamic_cast<FineSlider&>(s);
    count.starts=count.ends=0;s.addListener(&count);
    bound.commitValue(s.getDoubleClickReturnValue());
    checkWheel(count.starts==1&&count.ends==1,"menu change gesture");
    s.removeListener(&count);s.setValue(start,sendNotificationSync);
    auto fraction=bound.valueToProportionOfLength(start);
    float dx=(fraction<.5?1.f:-1.f)*rail.getWidth()*.4f;
    for(bool fine:{false,true}){
        bound.mouseDown(event(0,fine));bound.mouseDrag(event(dx,fine));
        auto expected=fraction+(fine?.1:1.)*dx/rail.getWidth();
        if(std::abs(bound.fraction-expected)>1.e-5)throw std::runtime_error("B1 bound speed");
        double actual=bound.getValue();
        bound.mouseDrag(event(dx,!fine));bound.mouseUp(event(dx,!fine));
        if(actual!=bound.getValue())throw std::runtime_error("B1 bound toggle");
        bound.setValue(start,sendNotificationSync);
    }
    auto continuous=[&](FineSlider& s){
    auto range=s.getNormalisableRange();
    s.setRange(0,100,0);
    auto drag=[&](bool fine) {
        s.setValue(50,dontSendNotification);
        pos.x=s.getPositionOfValue(50);
        float d=rail.getWidth()*.32f;
        s.mouseDown(event(0,fine));s.mouseDrag(event(d,fine));
        auto v=s.getValue();
        s.mouseDrag(event(d,!fine));s.mouseUp(event(d,!fine));
        if(std::abs(v-s.getValue())>1.e-5)throw std::runtime_error("B1 shift toggle");
        return v-50;
    };
    auto normal=drag(false), fine=drag(true);
    s.setNormalisableRange(range);
    s.setValue(start,sendNotificationSync);
    if(!(normal>0 && std::abs(fine/normal-.1)<=.01))throw std::runtime_error("B1 shift ratio");
    };
    FineSlider probe(Slider::LinearHorizontal,Slider::NoTextBox);
    probe.setLookAndFeel(&s.getLookAndFeel());probe.setSize(s.getWidth(),s.getHeight());
    probe.setComponentID(s.getComponentID());probe.resized();
    rail=probe.getLookAndFeel().getSliderLayout(probe).sliderBounds;
    continuous(probe);
}
}
