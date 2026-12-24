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
static StringArray overflow;
static void png(const Image &im, const String &name) {
    FileOutputStream out(File::getCurrentWorkingDirectory().getChildFile(name + ".png"));
    out.setPosition(0);
    out.truncate();
    check(PNGImageFormat().writeImageToStream(im, out), "png");
}
// 語系表：沒有空格、沒有缺字、沒有和原文忘了翻、文字縮到 78% 都放得下。
static void languages(magnetui::Processor &p, const std::function<void(int, float)> &sing) {
    using namespace magnetlang;
    MemoryBlock before, after;
    p.getStateInformation(before);
    ctart::tooWide = [](const String &t, float need, int room) {
        overflow.addIfNotAlreadyThere(String(langs[current].code) + String(" [") + t + "] " + String(need, 0) + " > " + String(room));
    };
    for (int l = 0; l < count; ++l) {
        use(l);
        for (bool bold : {true, false}) {
            auto font = ctart::face(16, bold);
            auto face = font.getTypefacePtr();
            check(face->getName() == String(langs[l].font), "font fallback");
            for (auto &row : rows)
{
                const String text = ctart::zh(row.key); // 先留住字串，指標才不會懸空
                for (auto t = text.getCharPointer(); !t.isEmpty(); ++t)
                    if (!CharacterFunctions::isWhitespace(*t) && !face->getNominalGlyphForCodepoint(*t))
                        overflow.addIfNotAlreadyThere(String(langs[l].code) + String::fromUTF8(" 缺字 U+") +
                                                      String::toHexString(int(*t)));
            }
            check(!face->getNominalGlyphForCodepoint(0x10FFFD), "glyph detector sees nothing");
        }
        {
            // 反向確認：偵測器真的抓得到太長的字，抓完把紀錄還原。
            const auto keep = overflow;
            Image scrap(Image::RGB, 64, 64, true, SoftwareImageType());
            Graphics g(scrap);
            ctart::type(g, {0, 0, 40, 20}, "way too long for this box", Colours::white, 16);
            check(overflow.size() == keep.size() + 1, "overflow detector sees nothing");
            overflow = keep;
        }
        for (auto &row : rows)
            check(ctart::zh(row.key).isNotEmpty(), "empty translation");
        magnetui::Editor e(p);
        auto &b = *e.stage.board;
        b.stopTimer();
        String code = langs[l].code;
        for (int i = 0; i < p.getNumPrograms(); ++i) {
            p.setCurrentProgram(i);
            b.timerCallback();
            auto *label = dynamic_cast<Label *>(b.program.getChildComponent(0));
            check(label != nullptr, "combo label");
            auto need = GlyphArrangement::getStringWidth(label->getFont(), label->getText() + String::fromUTF8(" ＊"));
            if (need * .7f > label->getWidth())
                overflow.add(code + " preset " + label->getText());
        }
        for (int i = 0; i < b.scale.getNumItems(); ++i) {
            auto *label = dynamic_cast<Label *>(b.scale.getChildComponent(0));
            if (GlyphArrangement::getStringWidth(label->getFont(), b.scale.getItemText(i)) * .7f > label->getWidth())
                overflow.add(code + " scale " + b.scale.getItemText(i));
        }
        p.setCurrentProgram(0);
        sing(30, 0);
        b.timerCallback();
        ctart::snapshot(b, "lang-" + code + "-basic");
        for (auto &[c, text] : b.notesFor) {
            b.hint = ctart::zh(text);
            b.createComponentSnapshot(b.getLocalBounds(), true, 1.f);
        }
        b.hint = ctart::zh(b.notesFor[1].second);
        p.setCurrentProgram(3);
        sing(100, .15f);
        for (int i = 0; i < 12; ++i)
            b.timerCallback();
        b.hint = ctart::zh(b.notesFor[1].second);
        png(b.createComponentSnapshot(b.getLocalBounds(), true, 1.5f), "lang-" + code + "-sing");
        b.cover.showPoster(true);
        png(b.createComponentSnapshot(b.getLocalBounds(), true, 1.5f), "lang-" + code + "-about");
        b.cover.showPoster(false);
        p.setCurrentProgram(0);
        for (bool on : {false, true}) {
            b.bypass.setToggleState(on, sendNotificationSync);
            b.shift.setToggleState(on, sendNotificationSync);
            b.timerCallback();
            b.createComponentSnapshot(b.getLocalBounds(), true, 1.f);
        }
        b.bypass.setToggleState(false, sendNotificationSync);
        b.shift.setToggleState(false, sendNotificationSync);
    }
    ctart::tooWide = nullptr;
    use(0);
    p.setStateInformation(before.getData(), int(before.getSize()));
    p.getStateInformation(after);
    check(before == after, "language changed project state");
    for (auto &s : overflow)
        std::cout << "放不下 " << s << std::endl;
    check(overflow.isEmpty(), "text overflow or missing glyph");
    std::cout << count << " languages, " << std::size(rows) << " rows PASS" << std::endl;
}
// 任意視窗大小：紙面等比、置中、不出界；記住大小與語言但不寫進工程。
static void sizes(magnetui::Processor &p) {
    using namespace magnetlang;
    auto real = prefs();
    prefs() = File::getCurrentWorkingDirectory().getChildFile("ui-test.settings");
    prefs().deleteFile();
    MemoryBlock before, after;
    p.getStateInformation(before);
    {
        magnetui::Editor e(p);
        e.setVisible(true); // 只影響命中測試，沒有建立視窗
        check(e.getWidth() == 760 && e.getHeight() == 560 && e.isResizable(), "default size");
        for (auto size : {Point<int>(532, 392), {760, 560}, {1140, 840}, {1920, 1080}, {900, 1000}, {2560, 1440}}) {
            e.setSize(size.x, size.y);
            e.stage.sharpen();
            auto t = e.stage.board->getTransform();
            auto box = e.stage.board->getLocalBounds().toFloat().transformedBy(t);
            check(std::abs(t.mat00 - t.mat11) < 1e-6 && t.mat01 == 0 && t.mat10 == 0, "aspect");
            check(box.getX() > -.1f && box.getY() > -.1f && box.getRight() < size.x + .1f && box.getBottom() < size.y + .1f &&
                      std::abs(box.getCentreX() - size.x * .5f) < .1f && std::abs(box.getCentreY() - size.y * .5f) < .1f, "fit");
            // 縮放後點擊位置要對得上。
            auto at = e.stage.board->expand.getBounds().getCentre().toFloat().transformedBy(t);
            check(e.getComponentAt(at.roundToInt()) == &e.stage.board->expand, "hit test after scaling");
            const auto start = Time::getMillisecondCounterHiRes();
            auto im = e.createComponentSnapshot(e.getLocalBounds(), true, 1.f);
            std::cout << "size " << size.x << "x" << size.y << " scale " << t.mat00 << " full paint "
                      << Time::getMillisecondCounterHiRes() - start << " ms" << std::endl;
            png(im, "size-" + String(size.x) + "x" + String(size.y));
        }
        e.setSize(1140, 840);
        choose(4);
        e.stage.timerCallback();
        check(e.stage.board->tongue.getButtonText() == String::fromUTF8("한") && e.stage.board->isVisible(), "live language switch");
    }
    use(0);
    init();
    check(current == 4, "language remembered");
    {
        magnetui::Editor e(p);
        check(e.getWidth() == 1140 && e.getHeight() == 840, "size remembered");
    }
    p.getStateInformation(after);
    check(before == after, "window preferences leaked into project state");
    prefs().deleteFile();
    prefs() = real;
    check(match("zh-Hant-TW") == 0 && match("zh_HK") == 0 && match("zh-CN") == 1 && match("zh-Hans") == 1 && match("en-US") == 2 &&
              match("ja") == 3 && match("ko-KR") == 4 && match("fr") == 2, "language match");
    use(0);
    std::cout << "sizes and preferences PASS" << std::endl;
}
// 不帶參數全跑；帶 core、languages、sizes 可分給不同行程平行跑。
extern "C" __declspec(dllimport) int __stdcall PeekMessageW(void *, void *, unsigned, unsigned, unsigned);
extern "C" __declspec(dllimport) long long __stdcall DispatchMessageW(const void *);
// 真正開窗測全螢幕來回。只給隔離桌面用：check window
static void window(magnetui::Processor &p) {
    auto spin = [](int ms) {
        alignas(8) char message[64];
        for (const auto end = Time::getMillisecondCounter() + uint32(ms); Time::getMillisecondCounter() < end; Thread::sleep(2))
            while (PeekMessageW(message, nullptr, 0, 0, 1))
                DispatchMessageW(message);
    };
    magnetlang::prefs() = File::getCurrentWorkingDirectory().getChildFile("ui-window.settings");
    magnetlang::prefs().deleteFile();
    {
        magnetui::Editor e(p);
        e.addToDesktop(0);
        e.setTopLeftPosition(60, 60);
        e.setVisible(true);
        spin(400);
        const auto normal = e.getBounds();
        std::cout << "opened " << e.opened.toString() << " now " << normal.toString() << std::endl;
        const auto screen = Desktop::getInstance().getDisplays().getDisplayForRect(e.getScreenBounds())->totalArea;
        for (int round = 0; round < 3; ++round) {
            e.stage.board->expand.onClick();
            spin(500);
            check(e.full && e.stage.isOnDesktop() && e.stage.getScreenBounds() == screen, "full screen bounds");
            check(e.stage.board->expand.getToggleState() && e.getBounds() == normal, "host window untouched");
            if (!round) {
                magnetlang::choose(2); // 全螢幕中換語言要留在全螢幕
                spin(500);
                check(e.full && e.stage.board->expand.getToggleState() && e.stage.board->isShowing(), "language in full screen");
                png(e.stage.createComponentSnapshot(e.stage.getLocalBounds(), true, 1.f), "window-full");
                png(e.createComponentSnapshot(e.getLocalBounds(), true, 1.f), "window-parked");
            }
            check(e.stage.keyPressed(KeyPress(KeyPress::escapeKey)), "escape");
            spin(300);
            check(!e.full && !e.stage.isOnDesktop() && e.stage.getParentComponent() == &e &&
                      e.stage.getBounds() == e.getLocalBounds() && e.stage.board->isShowing(), "back in host");
        }
        png(e.createComponentSnapshot(e.getLocalBounds(), true, 1.f), "window-back");
        e.stage.board->expand.onClick();
        spin(200);
        check(e.full, "close while full");
        std::cout << "screen " << screen.toString() << std::endl;
    } // 全螢幕中直接關外掛也不能留下孤兒視窗
    spin(100);
    check(Desktop::getInstance().getNumComponents() == 0, "orphan window");
    check(magnetlang::open()->getIntValue("magnetWidth", -1) == -1, "full screen size saved as window size");
    magnetlang::prefs().deleteFile();
    std::cout << "PASS window" << std::endl;
}
int main(int argc, char **argv) {
    ScopedJuceInitialiser_GUI gui;
    const String part = argc > 1 ? argv[1] : "";
    try {
        // 驗收固定從繁中開始，也不讀寫使用者真正的偏好檔。
        magnetlang::prefs() = File::getCurrentWorkingDirectory().getChildFile("ui-none.settings");
        std::unique_ptr<AudioProcessor> instance(createPluginFilter());
        magnetlang::use(0);
        auto &p = static_cast<magnetui::Processor &>(*instance);
        check(p.getLatencySamples() == 480, "constructor latency");
        if (part == "window") {
            window(p);
            return 0;
        }
        MidiBuffer midi;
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
        p.prepareToPlay(48000, 480);
        if (part.isEmpty() || part == "languages")
            languages(p, render);
        if (part.isEmpty() || part == "sizes")
            sizes(p);
        if (part.isNotEmpty() && part != "core") {
            std::cout << "PASS " << part << std::endl;
            return 0;
        }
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
        auto &e = *static_cast<magnetui::Editor &>(*editor).stage.board;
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
        ctart::checkAbout(e, p, "magnet");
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
        // 宿主給開關參數中間值後還原存檔，要回到乾淨的 0 / 1。
        {
            MemoryBlock saved;
            shift->setValueNotifyingHost(0.f);
            p.getStateInformation(saved);
            shift->setValueNotifyingHost(.467f);
            p.setStateInformation(saved.getData(), int(saved.getSize()));
            check(shift->getValue() == 0.f, "switch restore");
        }
        // 沒開總開關就拉移調：自動打開；共振峰拉回 0 不動它。
        e.shift.setToggleState(false, sendNotificationSync);
        e.sliders[3].commitValue(5);
        check(e.shift.getToggleState() && p.raw[17]->load() == 1, "shift follows pitch");
        e.sliders[3].commitValue(0);
        e.shift.setToggleState(false, sendNotificationSync);
        e.cover.showPoster(true);
        editor.reset();
        editor.reset(p.createEditor());
        check(!static_cast<magnetui::Editor &>(*editor).stage.board->cover.getToggleState(), "reopened in about");
        std::cout << "PASS" << std::endl;
    } catch (const std::exception &e) {
        std::cerr << e.what() << std::endl;
        return 1;
    }
}
