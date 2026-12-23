// SPDX-License-Identifier: AGPL-3.0-only
#include "plugin.cpp"

#include "gesture_test.h"
#include "snapshot.h"
#include <cstdlib>
#include <iostream>
static thread_local bool counting = false;
static thread_local size_t allocations = 0;
void *operator new(size_t n) {
    if (counting)
        ++allocations;
    if (void *ptr = std::malloc(n ? n : 1))
        return ptr;
    throw std::bad_alloc();
}
void operator delete(void *p) noexcept { std::free(p); }
void operator delete(void *p, size_t) noexcept { std::free(p); }
void *operator new[](size_t n) { return ::operator new(n); }
void operator delete[](void *p) noexcept { std::free(p); }
void operator delete[](void *p, size_t) noexcept { std::free(p); }
void check(bool x, const char *why) {
    if (!x)
        throw std::runtime_error(why);
}
struct Gestures : AudioProcessorParameter::Listener {
    int begins = 0, ends = 0;
    void parameterValueChanged(int, float) override {}
    void parameterGestureChanged(int, bool begin) override {
        if (begin)
            begins++;
        else
            ends++;
    }
};
int main() {
    ScopedJuceInitialiser_GUI gui;
    try {
        std::unique_ptr<AudioProcessor> instance(createPluginFilter());
        auto &p = static_cast<magnetui::Processor &>(*instance);
        check(p.getLatencySamples() == 480, "constructor latency");
        MidiBuffer midi;
        for (int channels : {1, 2, 6}) {
            auto layout = p.getBusesLayout();
            layout.getChannelSet(true, 0) = layout.getChannelSet(false, 0) =
                AudioChannelSet::canonicalChannelSet(channels);
            check(p.setBusesLayout(layout) == (channels < 3), "layout");
            if (channels == 6)
                continue;
            for (int sr : {44100, 48000, 88200, 96000, 192000}) {
                p.prepareToPlay(sr, 2048);
                AudioBuffer<float> b(channels, 2048);
                b.clear();
                b.setSample(0, 0, 1);
                p.processBlock(b, midi);
                int r = p.getLatencySamples();
                check(r == sr / 100 && b.getSample(0, r) == 1, "impulse");
                std::cout << channels << "ch " << sr << " " << r << std::endl;
            }
        }
        p.prepareToPlay(48000, 480);
        AudioBuffer<float> b(2, 480);
        auto render = [&](int blocks, float gain) {
            for (int j = 0; j < blocks; j++) {
                for (int i = 0; i < 480; i++) {
                    double ph = juce::MathConstants<double>::twoPi * (j * 480 + i) * 220 *
                                std::exp2(.35 / 12) / 48000;
                    float x = float(gain * (sin(ph) + .8 * sin(3 * ph) + .25 * sin(5 * ph)));
                    b.setSample(0, i, x);
                    b.setSample(1, i, x);
                }
                p.processBlock(b, midi);
            }
        };
        auto pitch = p.state.getParameter("pitch"), shift = p.state.getParameter("shift");
        counting = true;
        for (int j = 0; j < 200; j++) {
            p.api.set(p.h, 14, float(j));
            pitch->setValueNotifyingHost(float(j % 25) / 24);
            shift->setValueNotifyingHost(1.f);
            render(1, .13f);
        }
        counting = false;
        std::cout << "B4 C++ allocations " << allocations << std::endl;
        check(!allocations, "process allocations");
        p.setCurrentProgram(0);
        p.reset();
        b.clear();
        p.processBlock(b, midi);
        std::unique_ptr<AudioProcessorEditor> editor(p.createEditor());
        auto &e = static_cast<magnetui::Editor &>(*editor);
        e.stopTimer();
        auto snap = [&](String name, bool menu = false) {
            if (!menu)
                ctart::snapshot(e, name);
            for (float scale : {1.f, 1.25f, 1.5f, 2.f}) {
                if (!menu && scale != 1.25f)
                    continue;
                auto im = e.createComponentSnapshot(e.getLocalBounds(), true, scale);
                if (menu) {
                    Graphics g(im);
                    g.addTransform(AffineTransform::scale(scale));
                    g.reduceClipRegion(333, 186, 165, 320);
                    g.setOrigin(333, 186);
                    e.art.drawPopupMenuBackground(g, 165, 320);
                    for (int i = 0; i < 10; i++)
                        e.art.drawPopupMenuItem(g, {0, i * 32, 165, 32}, false, true, i == 2, i == 2, false,
                                                e.scale.getItemText(i), {}, nullptr, nullptr);
                }
                FileOutputStream out(File::getCurrentWorkingDirectory().getChildFile(
                    name + (scale == 1 ? String() : "-" + String(roundToInt(scale * 100))) + ".png"));
                out.setPosition(0);
                out.truncate();
                check(PNGImageFormat().writeImageToStream(im, out), "png");
            }
        };
        ctart::checkAbout(e, "magnet");
        e.cover.showPoster(true);
        snap("magnet-about");
        e.cover.showPoster(false);
        snap("magnet-basic");
        snap("magnet-menu", true);
        p.setCurrentProgram(3);
        render(100, .15f);
        for (int i = 0; i < 12; i++)
            e.timerCallback();
        std::cout << "C2 " << e.heard << " " << e.goal << " " << e.needle << " " << e.correction << std::endl;
        check(e.shown == 57 && e.goal == 57 && std::abs(e.needle - 35) < 2 && std::abs(e.correction + 35) < 2,
              "meter");
        snap("magnet-signal");
        Gestures monitor;
        for (auto a : p.getParameters())
            a->addListener(&monitor);
        e.keys.begin(1);
        e.keys.finish();
        for (auto a : p.getParameters())
            a->removeListener(&monitor);
        check(e.keys.mask() == 4093 && e.keys.val(1) == 0 && monitor.begins == 1 && monitor.ends == 1,
              "keyboard gesture");
        e.timerCallback();
        snap("magnet-custom");
        MemoryBlock state;
        p.getStateInformation(state);
        e.keys.begin(0);
        e.keys.finish();
        p.setStateInformation(state.getData(), int(state.getSize()));
        check(e.keys.mask() == 4093, "state");
        p.setCurrentProgram(4);
        check(e.keys.mask() == 4093, "preset changed scale");
        std::cout << "state bytes " << state.getSize() << std::endl;
        render(30, 0);
        e.timerCallback();
        check(e.shown == -1 && e.goal == -1, "silence");
        snap("magnet-quiet");
        p.setCurrentProgram(0);
        for (auto &s : e.sliders) {
            std::cout << s.getName() << std::endl;
            ctart::gestureTest(s);
        }
        e.keys.begin(5);
        check(e.keys.keyPressed(KeyPress(KeyPress::escapeKey)) && e.keys.mask() == 4093, "cancel key paint");
        check(e.keys.keyPressed(KeyPress(KeyPress::rightKey)) &&
                  e.keys.keyPressed(KeyPress(KeyPress::spaceKey)) && e.keys.mask() == (4093 ^ 64),
              "keyboard navigation");
        for (auto &s : e.sliders) {
            const auto start = s.getValue();
            s.gesture = std::make_unique<Slider::ScopedDragNotification>(s);
            s.setValue(start == s.getMinimum() ? s.getMaximum() : s.getMinimum(), sendNotificationSync);
            check(e.keyPressed(KeyPress(KeyPress::escapeKey), &s) && !s.gesture && s.getValue() == start,
                  "cancel slider drag");
        }
        std::cout << "keyboard and escape PASS" << std::endl;
        ctart::checkReopen(p, editor);
        std::cout << "PASS" << std::endl;
    } catch (const std::exception &e) {
        std::cerr << e.what() << std::endl;
        return 1;
    }
}
