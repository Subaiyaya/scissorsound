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
        auto &p = static_cast<spaceui::Processor &>(*ptr);
        p.prepareToPlay(48000, 256);
        check(!p.getLatencySamples(), "latency");
        std::unique_ptr<AudioProcessorEditor> ed(p.createEditor());
        auto &e = static_cast<spaceui::Editor &>(*ed);
        auto save = [&](String name) { ctart::snapshot(e, name); };
        ctart::checkAbout(e, "space");
        ctart::gestureTest(*e.knobs[0]);
        save("space-basic");
        const auto plot = e.createComponentSnapshot({39, 115, 95, 58});
        int linePixels = 0;
        for (int y = 0; y < plot.getHeight(); ++y)
            for (int x = 0; x < plot.getWidth(); ++x)
                linePixels += plot.getPixelAt(x, y).getBlue() > 165;
        check(linePixels > 60, "tail envelope");
        AudioBuffer<float> buffer(2, 256);
        MidiBuffer midi;
        for(int k=0;k<16;++k){
            for(int j=0;j<256;++j)for(int ch=0;ch<2;++ch)buffer.setSample(ch,j,.05f*std::sin(.1f*(k*256+j)));
            p.processBlock(buffer,midi);
        }
        e.timerCallback();save("space-light");
        for (int k = 0; k < 20; ++k) {
            for (int i = 0; i < 256; ++i) {
                float x = .3f * std::sin(MathConstants<float>::twoPi * (256 * k + i) * 1000 / 48000);
                buffer.setSample(0, i, x);
                buffer.setSample(1, i, -x);
            }
            p.processBlock(buffer, midi);
        }
        e.timerCallback();
        save("space-signal");
        check(p.getNumPrograms() == 5 && p.getTailLengthSeconds() >= 6, "presets and tail");
        check(e.knobs[0]->isVisible() && !e.knobs[4]->isVisible(), "basic");
        e.more.setToggleState(true, dontSendNotification);
        e.more.onClick();
        check(!e.knobs[0]->isVisible() && e.knobs[4]->isVisible(), "advanced");
        p.setCurrentProgram(2);
        e.timerCallback();
        check(std::abs(p.raw[1]->load() - 2.35f) < .001, "preset");
        save("space-advanced");
        check(e.art.builds == 1, "frame cache");
        MemoryBlock blob;
        p.getStateInformation(blob);
        auto expected = p.raw[1]->load();
        p.setCurrentProgram(0);
        check(p.raw[1]->load() != expected, "change");
        p.setStateInformation(blob.getData(), int(blob.getSize()));
        check(std::abs(p.raw[1]->load() - expected) < .001, "state");
        check(p.getCurrentProgram() == 2, "program");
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
        std::cout << "space PASS\n";
        return 0;
    } catch (const std::exception &ex) {
        std::cerr << ex.what() << std::endl;
        return 1;
    }
}
