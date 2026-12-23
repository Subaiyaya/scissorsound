// SPDX-License-Identifier: AGPL-3.0-only
#include "plugin.cpp"
#include "snapshot.h"
#include "gesture_test.h"
#include <iostream>
using namespace juce;
static void check(bool ok, const char *what) {
    if (!ok)
        throw std::runtime_error(what);
}
int main() {
    ScopedJuceInitialiser_GUI gui;
    try {
        std::unique_ptr<AudioProcessor> ptr(createPluginFilter());
        auto &p = static_cast<equi::Processor &>(*ptr);
        p.prepareToPlay(48000, 256);
        check(!p.getLatencySamples(), "latency");
        std::unique_ptr<AudioProcessorEditor> ed(p.createEditor());
        auto &e = static_cast<equi::Editor &>(*ed);
        auto save = [&](String name) { ctart::snapshot(e, name); };
        ctart::checkAbout(e, "eq");
        const auto checkBleed = [&] {
            e.cover.showPoster(true);
            auto poster = e.createComponentSnapshot(e.getLocalBounds());
            for (auto pt : {Point<int>(2, e.getHeight() / 2), Point<int>(e.getWidth() - 3, e.getHeight() / 2),
                            Point<int>(e.getWidth() / 2, e.getHeight() - 3)})
                check(poster.getPixelAt(pt.x, pt.y) != ctart::paper, "poster bleed");
            e.cover.showPoster(false);
        };
        checkBleed();
        save("eq-basic");
        AudioBuffer<float> buffer(2, 256);
        MidiBuffer midi;
        for(int k=0;k<16;++k){
            for(int j=0;j<256;++j)for(int ch=0;ch<2;++ch)buffer.setSample(ch,j,.05f*std::sin(.1f*(k*256+j)));
            p.processBlock(buffer,midi);
        }
        e.timerCallback();save("eq-light");
        for (int k = 0; k < 20; ++k) {
            for (int i = 0; i < 256; ++i) {
                float x = .3f * std::sin(MathConstants<float>::twoPi * (256 * k + i) * 1000 / 48000);
                buffer.setSample(0, i, x);
                buffer.setSample(1, i, -x);
            }
            p.processBlock(buffer, midi);
        }
        auto event = [&](float f, float gain) {
            Point<float> pos(e.fx(f), e.yf(gain));
            return MouseEvent(Desktop::getInstance().getMainMouseSource(), pos,
                              ModifierKeys::leftButtonModifier, 1, 0, 0, 0, 0, &e, &e, Time::getCurrentTime(),
                              pos, Time::getCurrentTime(), 2, false);
        };
        e.timerCallback();
        check(e.spectrum.amplitude[85] > .2f, "stereo spectrum");
        e.mouseDoubleClick(event(500, 3));
        check(e.get(0) == 1 && std::abs(e.get(1) - 500) < .2, "add");
        for (int w : {800, 920, 1400}) {
            e.setSize(w, w / 2 + 84);
            e.mouseDown(event(e.get(1), e.get(2)));
            e.mouseDrag(event(1000, -4));
            e.mouseUp(event(1000, -4));
            check(std::abs(e.get(1) - 1000) < .2 && std::abs(e.get(2) + 4) < .11, "drag");
        }
        for(int w:{800,920,1500}){
            e.setSize(w,w==800?450:w==920?544:940);
            auto start=e.node(0);
            auto move=[&](float dx,float dy,int mask){
                return MouseEvent(Desktop::getInstance().getMainMouseSource(),start.translated(dx,dy),
                    ModifierKeys(mask|ModifierKeys::leftButtonModifier),1,0,0,0,0,&e,&e,Time::getCurrentTime(),start,Time::getCurrentTime(),1,dx||dy);
            };
            e.mouseDown(move(0,0,0));e.mouseDrag(move(100,0,ModifierKeys::shiftModifier));
            check(std::abs((e.node(0).x-start.x)/100-.1f)<=.01f,"node fine");
            save("eq-drag-"+String(w));
            auto gain=e.get(2);e.mouseDrag(move(125,10,ModifierKeys::ctrlModifier));
            check(e.get(2)==gain,"node lock");e.mouseUp(move(125,10,0));
            e.set(1,1000);e.set(2,-4);
        }
        e.setSize(920,544);
        e.mouseWheelMove(event(1000, -4), MouseWheelDetails{0, .2f, false, true, false});
        check(e.get(3) > 1, "wheel");
        e.solo.onClick();
        check(e.get(barber::Solo) == 1, "solo");
        e.solo.onClick();
        e.more.setToggleState(true, dontSendNotification);
        e.more.onClick();
        check(e.sliders[3].isVisible(), "dynamic");
        e.set(4, -6);
        e.set(5, -36);
        e.setSize(920, 544);
        p.processBlock(buffer, midi);
        e.timerCallback();
        save("eq-edit");
        auto& freq=e.sliders[0];
        check(freq.valueToProportionOfLength(1000)>=.45 && freq.valueToProportionOfLength(1000)<=.60
            && freq.valueToProportionOfLength(200)-freq.valueToProportionOfLength(100)>=.08,"B1 log Hz");
        auto prevHz=freq.getValue();
        freq.setValue(100,sendNotificationSync);
        auto wheelHz=[&](float direction){
            freq.mouseWheelMove(event(100,-4).getEventRelativeTo(&freq),MouseWheelDetails{0,direction*60.f/256.f,false,true,false});
            std::cout<<"wheel Hz "<<freq.getValue()<<std::endl;
        };
        wheelHz(1);check(freq.getValue()>=105&&freq.getValue()<=109,"wheel 100 Hz");
        wheelHz(-1);check(std::abs(freq.getValue()-100)<=freq.getInterval(),"wheel return");
        freq.setValue(prevHz,sendNotificationSync);
        ctart::gestureTest(e.sliders[1]);
        for (int w : {800, 1500}) {
            e.setSize(w, w == 800 ? 450 : 940);
            checkBleed();
            for (auto *button : {&e.bypass, &e.solo, &e.more, &e.remove})
                check(button->getWidth() >= 32 && button->getHeight() >= 32, "button target");
            check(!e.more.getBounds().intersects(e.remove.getBounds()), "button spacing");
            save("eq-edit-" + String(w));
        }
        e.setSize(920, 544);
        MemoryBlock blob;
        p.getStateInformation(blob);
        auto expected = p.raw[1]->load();
        p.setCurrentProgram(0);
        check(p.raw[1]->load() != expected, "change");
        p.setStateInformation(blob.getData(), int(blob.getSize()));
        check(std::abs(p.raw[1]->load() - expected) < .001, "state");
        check(e.get(4) == -6 && e.get(0) == 1, "range");
        auto where=e.node(0);
        e.mouseDown(MouseEvent(Desktop::getInstance().getMainMouseSource(),where,ModifierKeys::rightButtonModifier,
            1,0,0,0,0,&e,&e,Time::getCurrentTime(),where,Time::getCurrentTime(),1,false));
        check(e.get(0)==1 && e.selected==0,"right click retains band");
        e.bandAction(3);check(!e.get(0),"menu delete");e.set(0,1);e.select(0);
        e.erase();
        check(!e.get(0), "erase");
        AudioBuffer<float> before;
        before.makeCopyOf(buffer);
        p.processBlockBypassed(buffer, midi);
        // Mid-stream bypass now fades over 5 ms (240 samples at 48 kHz).
        for (int i = 0; i < 2; ++i) {
            for (int j = 0; j < 240; ++j)
                check(std::isfinite(buffer.getSample(i, j)), "bypass fade");
            check(
                !std::memcmp(before.getReadPointer(i, 240), buffer.getReadPointer(i, 240), 16 * sizeof(float)),
                "end of bypass fade");
        }
        buffer.makeCopyOf(before);
        p.processBlockBypassed(buffer, midi);
        for (int i = 0; i < 2; ++i)
            check(!std::memcmp(before.getReadPointer(i), buffer.getReadPointer(i), 256 * sizeof(float)),
                  "bypass");
        ctart::checkReopen(p, ed);
        std::cout << "eq PASS\n";
        return 0;
    } catch (const std::exception &ex) {
        std::cerr << ex.what() << std::endl;
        return 1;
    }
}
