// SPDX-License-Identifier: AGPL-3.0-only
#pragma once
#include "collage.h"
namespace ctart {
struct FineSlider : Slider {
    using Slider::Slider;
    std::unique_ptr<ScopedDragNotification> gesture;
    double lastX=0, fraction=0, wheel=0;
    void configure(String id,String unit){
        wheel=0;
        setVelocityModeParameters(1,1,0,false);
        setTooltip(getName()+" "+unit+zh("，Shift 細調，雙擊還原"));
        if(getMinimum()>0 && (unit=="Hz" || id=="release" || id=="attack" || id=="speed")){
            NormalisableRange<double> r(getMinimum(),getMaximum(),
                [](double a,double b,double t){return a*std::pow(b/a,t);},
                [](double a,double b,double x){return std::log(x/a)/std::log(b/a);});
            r.interval=getInterval();setNormalisableRange(r);
        }
    }
    void mouseDown(const MouseEvent& e) override {
        if(e.mods.isPopupMenu()){
            PopupMenu menu;menu.setLookAndFeel(&getLookAndFeel());
            menu.addItem(1,zh("輸入數值"));menu.addItem(2,zh("回預設值"));
            menu.addItem(3,zh("複製"));menu.addItem(4,zh("貼上"));
            menu.showMenuAsync(PopupMenu::Options().withTargetComponent(this),[s=Component::SafePointer<FineSlider>(this)](int i){
                if(!s)return;
                if(i==1)s->showTextBox();
                if(i==2)s->commitValue(s->getDoubleClickReturnValue());
                if(i==3)SystemClipboard::copyTextToClipboard(s->getTextFromValue(s->getValue()));
                if(i==4)s->commitValue(s->getValueFromText(SystemClipboard::getTextFromClipboard()));
            });return;
        }
        if(!e.mods.isLeftButtonDown()||e.getNumberOfClicks()>1)return;
        gesture=std::make_unique<ScopedDragNotification>(*this);
        lastX=e.position.x;
        auto rail=getLookAndFeel().getSliderLayout(*this).sliderBounds;
        if(std::abs(lastX-getPositionOfValue(getValue()))>8)
            setValue(proportionOfLengthToValue(jlimit(0.,1.,(lastX-rail.getX())/jmax(1,rail.getWidth()))),sendNotificationSync);
        fraction=valueToProportionOfLength(getValue());repaint();
    }
    void mouseDrag(const MouseEvent& e) override {
        if(!gesture || lastX==e.position.x)return;
        auto width=getLookAndFeel().getSliderLayout(*this).sliderBounds.getWidth();
        fraction=jlimit(0.,1.,fraction+(e.position.x-lastX)*(e.mods.isShiftDown()?.1:1.)/jmax(1,width));
        lastX=e.position.x;setValue(proportionOfLengthToValue(fraction),sendNotificationSync);repaint();
    }
    void mouseUp(const MouseEvent&) override {gesture.reset();repaint();}
    void commitValue(double value){
        if(gesture){setValue(value,sendNotificationSync);return;}
        ScopedDragNotification notify(*this);
        setValue(value,sendNotificationSync);
    }
    void mouseWheelMove(const MouseEvent& e,const MouseWheelDetails& w) override {
        if(gesture||!isEnabled())return;
        // JUCE Windows maps one physical detent to 60/256.
        wheel+=(w.deltaY?w.deltaY:w.deltaX)*256./60.;
        int ticks=int(wheel);wheel-=ticks;
        if(!ticks)return;
        if(e.mods.isShiftDown())
            commitValue(getValue()+ticks*getInterval());
        else {
            auto pos=valueToProportionOfLength(getValue())+ticks*.01;
            commitValue(proportionOfLengthToValue(jlimit(0.,1.,pos)));
        }
    }
    void paintOverChildren(Graphics& g) override {
        if(!gesture)return;
        auto rail=getLookAndFeel().getSliderLayout(*this).sliderBounds;
        auto r=Box(104,22).withCentre({roundToInt(getPositionOfValue(getValue())),rail.getCentreY()-24}).constrainedWithin(getLocalBounds());
        g.setColour(card);g.fillRect(r);g.setColour(ink);g.drawRect(r);
        type(g,r,getTextFromValue(getValue()),ink,14);
    }
};
}
