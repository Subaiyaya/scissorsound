// SPDX-License-Identifier: AGPL-3.0-only
#include <juce_audio_processors/juce_audio_processors.h>
#include "plugin.h"
#include "theme.h"
#include "snapshot.h"
#include "gesture_test.h"
#include <iostream>
namespace ess_icon {
#include "badges/ess/ct_badge_data.h"
}
namespace ride_icon {
#include "badges/ride/ct_badge_data.h"
}
namespace glue_icon {
#include "badges/glue/ct_badge_data.h"
}
namespace push_icon {
#include "badges/push/ct_badge_data.h"
}
#ifdef CT_CHECK_PAIR
namespace click_icon {
#include "badges/click/ct_badge_data.h"
}
namespace room_icon {
#include "badges/room/ct_badge_data.h"
}
#endif
// Exercise the actual preset lists without instantiating six JUCE wrappers.
#undef CT_FACTORY
#define CT_FACTORY(t, sc, ...)                                                                                 \
    static std::vector<CTPreset> t##_programs() { return {__VA_ARGS__}; }
#include "../plugins/ess/plugin.cpp"
#include "../plugins/ride/plugin.cpp"
#include "../plugins/glue/plugin.cpp"
#include "../plugins/push/plugin.cpp"
#ifdef CT_CHECK_PAIR
#include "../plugins/click/plugin.cpp"
#include "../plugins/room/plugin.cpp"
#endif
#undef CT_FACTORY
using namespace juce;
static void check(bool condition, const char *test) {
    if (!condition)
        throw std::runtime_error(test);
}
void rideSignalTest(AudioProcessorEditor&);
void exerciseMeter(AudioProcessorEditor&);
static void exercise(CTCore api, std::vector<CTPreset> programs) {
    check(api.svg && *api.svg && Drawable::createFromImageData(api.svg, std::strlen(api.svg)) != nullptr,
          "SVG");
    const auto theme = JSON::parse(String::fromUTF8(themeJSON));
    auto name = theme["branding"]["products"][Identifier(api.code)].toString();
    auto tag = theme["branding"]["series"].toString() + "  /  " +
               theme["tools"][Identifier(api.code)]["action"].toString();
    std::unique_ptr<AudioProcessor> p(ctPlugin(api, name.toRawUTF8(), tag.toRawUTF8(), programs));
    check(p->getBusCount(true) == (api.keyed ? 2 : 1), "bus count");
    if (api.keyed)
        check(p->getBus(true, 1)->enable(true), "enable sidechain");
    const String id(api.code);
    const int nominal = id == "ride" ? 1147 : id == "push" ? 245 : id == "click" ? 528 : id == "room" ? 1024 : 0;
    const int at48k = id == "ride" ? 1248 : id == "push" ? 264 : id == "click" ? 576 : id == "room" ? 1024 : 0;
    check(p->getLatencySamples() == nominal, "initial latency");
    p->prepareToPlay(48000, 256);
    check(p->getLatencySamples() == at48k, "48k latency");
    auto *a = p->getParameters()[0];
    a->setValueNotifyingHost(.35f);
    const float expected = a->getValue();
    MemoryBlock state;
    p->getStateInformation(state);
    p->setCurrentProgram(1);
    p->setStateInformation(state.getData(), int(state.getSize()));
    check(std::abs(a->getValue() - expected) < 1e-5 && p->getCurrentProgram() == 0, "restore state");
    AudioBuffer<float> buffer(p->getTotalNumInputChannels(), 256);
    buffer.clear();
    MidiBuffer midi;
    p->processBlock(buffer, midi);
    check(buffer.getMagnitude(0, 256) == 0, "silence");
    p->setCurrentProgram(0);
    std::unique_ptr<AudioProcessorEditor> e(p->createEditor());
#ifdef CT_CHECK_LIVE
    rideSignalTest(*e);
#endif
    ctart::checkAbout(*e, id);
    const bool pair = id == "click" || id == "room";
    for (int page = 0; page < (pair ? 1 : 2); ++page) {
        int n = 0;
        TextButton *more = nullptr, *dry = nullptr, *wet = nullptr;
        for (auto *component : e->getChildren()) {
            if (!component->isVisible())
                continue;
            check(e->getLocalBounds().contains(component->getBounds()), "component bounds");
            if (auto *s = dynamic_cast<Slider *>(component)) {
                ++n;
                check(s->isHorizontal(), "horizontal");
        ctart::gestureTest(*s);
                if (s->getComponentID() == "monitor") {
                    s->setValue(.375, sendNotificationSync);
                    check(std::abs(p->getParameters()[3]->getValue() - .375f) < .001f, "continuous monitor");
                    check(s->getTextFromValue(s->getValue()) == "37.5%", "monitor text");
                    s->setValue(0, sendNotificationSync);
                }
            }
            if (auto *b = dynamic_cast<TextButton *>(component)) {
                if (b->getComponentID() == "listen")
                    ++n;
                else if (b->getButtonText() == ctart::zh("進階設定"))
                    more = b;
                else if (b->getButtonText() == ctart::zh("原音"))
                    dry = b;
                else if (b->getButtonText() == ctart::zh("處理後"))
                    wet = b;
            }
        }
        const int first = id == "room" || id == "glue" || id == "push" ? 2 : id == "click" ? 4 : 3;
        check(n == (page ? (id == "glue" ? 5 : 2) : first), "control count");
        check(dry && wet && wet->getToggleState(), "compare");
        ctart::snapshot(*e, id + (page ? "-advanced" : "-basic"));
        dry->setToggleState(true, sendNotificationSync);
        check(p->getBypassParameter()->getValue() == 1 && !wet->getToggleState(), "dry");
        wet->onClick();
        check(p->getBypassParameter()->getValue() == 0 && wet->getToggleState(), "wet");
        if (!page) {
            check((more == nullptr) == pair, "advanced toggle");
            if (more) {
                more->setToggleState(true, dontSendNotification);
                more->onClick();
            }
        }
    }
#ifdef CT_CHECK_LIVE
    exerciseMeter(*e);
    // Feed synthetic blocks directly to the processor. No device or peer.
    for (auto *component : e->getChildren())
        if (auto *b = dynamic_cast<TextButton *>(component); b && b->getButtonText() == ctart::zh("基本設定")) {
            b->setToggleState(false, dontSendNotification);
            b->onClick();
        }
    for (int k = 0; k < 91; ++k) {
        for (int j = 0; j < 6; ++j) {
            for (int i = 0; i < 256; ++i) {
                double t = ((k * 6 + j) * 256 + i) / 48000.;
                double envelope = std::pow(.5 + .5 * std::sin(10 * t), 2) * (.72 + .28 * std::cos(31 * t));
                float sample = float(.95 * envelope * std::sin(MathConstants<double>::twoPi * 223 * t));
                if (k % 19 < 5)
                    sample += float(.35 * std::sin(MathConstants<double>::twoPi * 7400 * t));
                if (k % 17 == 0 && i == 127)
                    sample = .92f;
                for (int ch = 0; ch < buffer.getNumChannels(); ++ch)
                    buffer.setSample(ch, i, sample);
            }
            p->processBlock(buffer, midi);
        }
        if(k==4){
            for(int j=0;j<16;++j){
                for(int i=0;i<256;++i)for(int ch=0;ch<buffer.getNumChannels();++ch)
                    buffer.setSample(ch,i,.045f*std::sin(.04f*float(j*256+i)));
                p->processBlock(buffer,midi);
            }
            Thread::sleep(38);Timer::callPendingTimersSynchronously();ctart::snapshot(*e,id+"-light");
        }
        Thread::sleep(37);
        Timer::callPendingTimersSynchronously();
    }
    ctart::snapshot(*e, id + "-signal");
#endif

    check(dynamic_cast<ctart::Print &>(e->getLookAndFeel()).builds == 1, "frame cache");
    ctart::checkReopen(*p, e);
    e.reset();
    p->releaseResources();
    std::cout << api.code << " PASS\n";
}
#define CHECK_CORE(t, key)                                                                                     \
    exercise({#t, key, ct_##t##_create, ct_##t##_prepare, ct_##t##_set_param, ct_##t##_process,                \
              ct_##t##_latency, ct_##t##_reset, ct_##t##_destroy, ct_##t##_params, ct_##t##_meter,             \
              t##_icon::ctBadgeData},                                                                          \
             t##_programs())
int main() {
    ScopedJuceInitialiser_GUI runtime;
    try {
        if(std::getenv("CT_RIDE_FIRST"))CHECK_CORE(ride,nullptr);
        CHECK_CORE(ess, ct_ess_process_sc);
        CHECK_CORE(ride, nullptr);
        CHECK_CORE(glue, ct_glue_process_sc);
        CHECK_CORE(push, ct_push_process_sc);
#ifdef CT_CHECK_PAIR
        CHECK_CORE(click, nullptr);
        CHECK_CORE(room, nullptr);
#endif
    } catch (const std::exception &e) {
        std::cerr << e.what() << "\n";
        return 1;
    }
}
