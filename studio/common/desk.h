// SPDX-License-Identifier: AGPL-3.0-only
#pragma once
#include "slider.h"
#include "plugin.h"

namespace ctart {
inline String reading(double v, const String &unit, double step, bool positive = false) {
    int dp = step < .05 ? 2 : step < .5 ? 1 : 0;
    if (unit == "%" && std::abs(v - std::round(v)) < .001)
        dp = 0;
    return String(positive && v > 0 ? "+" : "") + String(v, dp) +
           ((unit == "%" || unit == ":1" || unit.isEmpty()) ? "" : " ") + unit;
}

// Shared control card. The host parameter order stays intact even when a
// formerly advanced control moves to the first page.
template <class Processor> struct Desk : AudioProcessorEditor, private Timer {
    using State = AudioProcessorValueTreeState;
    Processor &p;
    Print art;
    Cover cover{art};
    TextButton more, off{zh("原音")}, wet{zh("處理後")};
    ComboBox menu;
    TooltipWindow tooltip{this,450};
    std::array<float,90> reductionHistory{};
    float held=0,peakValue=0,displayDb=0;
    double peakUntil=0,lastMeter=0,nextNumber=0;
    virtual float gainReading() const {
        return Print::quiet(levels[0])?0.f:std::abs(levels[2]);
    }
    void updateMeter(double now,float target){
        const bool ride=art.spec.kind==Kind::ride;
        const float limit=ride?p.raw[1]->load():20.f;
        target=jlimit(-limit,limit,target);
        if(ride){
            peakValue=jlimit(-limit,limit,peakValue);
            held=jlimit(-limit,limit,held);
            if(now>=peakUntil||std::abs(target)>std::abs(peakValue)){peakValue=target;peakUntil=now+1.5;}
            // Sample the number and bar together, keeping history at 30 Hz.
            if(now<nextNumber&&target!=0){
                displayDb=held;
                std::rotate(reductionHistory.begin(),reductionHistory.begin()+1,reductionHistory.end());
                reductionHistory.back()=target;
                return;
            }
        }
        float fall=20.f*float(now-lastMeter);lastMeter=now;
        if(target*held<=0 || std::abs(target)>std::abs(held))held=target;
        else held=std::copysign(jmax(std::abs(target),std::abs(held)-fall),held);
        if(now>=peakUntil||std::abs(target)>std::abs(peakValue)){peakValue=target;peakUntil=now+1.5;}
        if(now>=nextNumber||ride){displayDb=held;nextNumber=now+.1;}
        std::rotate(reductionHistory.begin(),reductionHistory.begin()+1,reductionHistory.end());
        reductionHistory.back()=held;
    }
    void drawReduction(Graphics& g){
        auto k=art.spec.kind;
        if(k!=Kind::ess&&k!=Kind::push&&k!=Kind::glue&&k!=Kind::ride)return;
        bool bipolar=k==Kind::ride;
        auto py=[&](float v){return roundToInt(bipolar?178-v*2.8f:122+v*5.6f);};
        g.setColour(plot);g.fillRect(622,111,62,134);
        g.setColour(art.bright);
        g.fillRect(628,jmin(py(0),py(held)),18,std::abs(py(held)-py(0)));
        g.setColour(card);g.fillRect(625,py(peakValue),24,2);
        for(int v:{0,3,6,12,20}){
            if(bipolar&&v==3)continue;
            auto mark=[&](int amount,int pos){
                g.setColour(axis);g.fillRect(647,pos,4,1);
                type(g,{652,pos-7,30,14},String(amount),card,11);
            };
            mark(-v,py(bipolar?-v:v));if(bipolar&&v)mark(v,py(v));
        }
        Path trail;
        for(int i=0;i<90;++i){
            float x=39+i*6.5f,y=(bipolar?130.f:115.f)+reductionHistory[i]*(bipolar?-.75f:1.5f);
            if(i)trail.lineTo(x,y);else trail.startNewSubPath(x,y);
        }
        g.setColour(bipolar?Colour(0xffff9086):art.bright);g.strokePath(trail,PathStrokeType(2));
    }
    OwnedArray<FineSlider> knobs;
    OwnedArray<TextButton> switches;
    OwnedArray<State::SliderAttachment> links;
    OwnedArray<State::ButtonAttachment> switchLinks;
    std::unique_ptr<State::ButtonAttachment> bypass;
    float levels[CT_METERS]{-120, -120, 0, -120, -120};
    static constexpr int ticks = 90;
    struct Sample {
        float in = -120, out = -120, gr = 0, tp = -120;
    };
    std::array<Sample, ticks> history{};
    bool advanced(int i) const {
        auto id = String(p.params[i].id);
        if ((art.spec.kind == Kind::room && id == "protect") ||
            (art.spec.kind == Kind::click && id == "sensitivity"))
            return false;
        return (p.params[i].advanced & 1) != 0;
    }
    String label(int i) const {
        if (art.spec.kind == Kind::room && String(p.params[i].id) == "amount")
            return zh("去回音");
        return zh(p.params[i].name);
    }
    Desk(Processor &owner, const var &palette, const char *svg)
        : AudioProcessorEditor(owner), p(owner), art(p.api.code, p.title, palette, svg) {
        setLookAndFeel(&art);
        tooltip.setLookAndFeel(&art);
        menu.setTooltip(zh("選擇預設組合，重選可還原"));
        off.setTooltip(zh("切換至未處理的原音"));wet.setTooltip(zh("聆聽處理後的聲音"));
        more.setTooltip(zh("切換基本與進階參數"));
        setOpaque(true);
        addAndMakeVisible(off);
        addAndMakeVisible(wet);
        off.setClickingTogglesState(true);
        off.onStateChange = [this] { wet.setToggleState(!off.getToggleState(), dontSendNotification); };
        wet.onClick = [this] { off.setToggleState(false, sendNotificationSync); };
        bypass = std::make_unique<State::ButtonAttachment>(p.state, "bypass", off);
        wet.setToggleState(!off.getToggleState(), dontSendNotification);
        addAndMakeVisible(menu);
        for (int i = 0; i < p.getNumPrograms(); ++i)
            menu.addItem(p.getProgramName(i), i + 1);
        menu.setSelectedId(p.program + 1, dontSendNotification);
        menu.onChange = [this] { if(menu.getSelectedId())p.setCurrentProgram(menu.getSelectedId() - 1); };
        bool extra = false;
        for (int i = 0; i < p.count && p.params[i].advanced >= 0; ++i) {
            const auto &a = p.params[i];
            extra |= advanced(i);
            auto *s = knobs.add(new FineSlider(Slider::LinearHorizontal, Slider::TextBoxAbove));
            auto *b = switches.add(new TextButton(label(i)));
            if (a.min_value == 0 && a.max_value == 1 && a.step == 1) {
                b->setClickingTogglesState(true);
                b->setComponentID("listen");b->setTooltip(zh("切換獨聽處理部分"));
                b->onStateChange = [this] { repaint(20, 298, 680, 80); };
                addChildComponent(b);
                switchLinks.add(new State::ButtonAttachment(p.state, a.id, *b));
            } else {
                addChildComponent(s);
                s->setName(label(i));
                s->setColour(Slider::textBoxTextColourId, art.accent);
                s->setColour(Slider::textBoxBackgroundColourId, card);
                links.add(new State::SliderAttachment(p.state, a.id, *s));
                s->textFromValueFunction = [unit = zh(a.unit), step = a.step, drive = String(a.id) == "drive"](
                                               double v) { return reading(v, unit, step, drive); };
                s->valueFromTextFunction = [](String v) { return v.trim().getDoubleValue(); };
                if (String(a.id) == "listen") {
                    s->setComponentID("monitor");
                    s->textFromValueFunction = [](double v) {
                        if (v < .0005)
                            return zh("關");
                        if (v > .9995)
                            return zh("開");
                        return String(v * 100, 1) + "%";
                    };
                    s->valueFromTextFunction = [](String v) {
                        return v.trim() == zh("開") ? 1. : v.trim().getDoubleValue() / 100.;
                    };
                }
                s->configure(a.id,zh(a.unit));s->updateText();
            }
        }
        more.setClickingTogglesState(true);
        more.onClick = [this] {
            resized();
            repaint(16, 283, 690, 104);
        };
        addChildComponent(more);
        more.setVisible(extra);
        addAndMakeVisible(cover);
        for (int i = 0; i < CT_METERS; ++i)
            levels[i] = p.api.meter(p.h, i);
        setSize(720, 460);
        startTimerHz(30);
    }
    ~Desk() override {
        stopTimer();
        setLookAndFeel(nullptr);
    }
    void resized() override {
        cover.place();
        menu.setBounds(535, 400, 166, 41);
        off.setBounds(18, 399, 98, 43);
        wet.setBounds(112, 399, 118, 43);
        more.setBounds(608, 13, 94, 42);
        more.setButtonText(zh(more.getToggleState() ? "基本設定" : "進階設定"));
        int n = 0;
        for (int i = 0; i < knobs.size(); ++i) {
            bool show = advanced(i) == more.getToggleState();
            bool toggle = switches[i]->getParentComponent() == this;
            knobs[i]->setVisible(show && !toggle);
            switches[i]->setVisible(show && toggle);
            n += show;
        }
        int j = 0;
        for (int i = 0; i < knobs.size(); ++i)
            if (knobs[i]->isVisible() || switches[i]->isVisible()) {
                int x = 28 + 664 * j++ / n + (n >= 4 ? 3 : 6), w = 664 / n - (n >= 4 ? 26 : 32);
                knobs[i]->setBounds(x, n >= 4 ? 301 : 309, w, n >= 4 ? 76 : 60);
                switches[i]->setBounds(x, n >= 4 ? 342 : 333, n >= 4 ? 64 : w, 33);
                for (auto *child : knobs[i]->getChildren())
                    if (auto *value = dynamic_cast<Label *>(child))
                        value->setJustificationType(n >= 4 ? Justification::centredLeft
                                                           : Justification::centredRight);
            }
    }
    void timerCallback() override {
        for (int i = 0; i < CT_METERS; ++i)
            levels[i] = p.api.meter(p.h, i);
        std::rotate(history.begin(), history.begin() + 1, history.end());
        history.back() = {levels[0], levels[1], levels[2], levels[4]};
        updateMeter(Time::getMillisecondCounterHiRes()*.001,gainReading());
        int program=p.program.load();
        auto& preset=p.presets[program].values;
        bool dirty=false;
        for(int j=0;j<p.count;++j)if(p.params[j].advanced>=0){
            auto* a=p.state.getParameter(p.params[j].id);
            float v=j<int(preset.size())?preset[j]:p.params[j].default_value;
            dirty|=std::abs(a->getValue()-a->convertTo0to1(v))>1.e-5f;
        }
        if(dirty)menu.setText(p.getProgramName(program)+zh("＊"),dontSendNotification);
        else menu.setSelectedId(program+1,dontSendNotification);
        if (!cover.getToggleState())
            repaint(18, 71, 684, 204);
    }
    void paint(Graphics &g) override {
        art.background(g, getWidth(), getHeight());
        if (g.clipRegionIntersects({18, 71, 684, 204})) {
            paintMeter(g);drawReduction(g);
            art.guide(g, art.spec.kind == Kind::space ? Box(335, 147, 344, 32) : Box(188, 161, 344, 34),
                      levels[CT_INPUT_DB]);
        }
        if (!g.clipRegionIntersects({17, 289, 685, 94}))
            return;
        bool first = true;
        for (int i = 0; i < knobs.size(); ++i) {
            auto &s = *knobs[i];
            auto &b = *switches[i];
            if (!s.isVisible() && !b.isVisible())
                continue;
            int x = s.getX(), w = s.getWidth();
            bool small = w < 170;
            if (!first) {
                g.setColour(Colour(0xffb9ad97));
                g.fillRect(x - (small ? 12 : 15), 311, 1, 55);
            }
            first = false;
            type(g, {x, s.getY(), small ? w : w / 2 - 6, small ? 21 : 27}, label(i), ink, small ? 16.f : 17.f,
                 Justification::centredLeft);
            if (b.isVisible())
                type(g, {x, s.getY() + (small ? 22 : 0), w, 24}, zh(b.getToggleState() ? "開" : "關"),
                     art.accent, 20, small ? Justification::centredLeft : Justification::centredRight);
        }
    }
    String io() const { return zh("輸入 ") + db(levels[0]) + zh("   /   輸出 ") + db(levels[1]) + " dBFS"; }
    void captions(Graphics &g, String left, String right, String bottom, String end) const {
        type(g, {38, 79, 250, 30}, left, card, 20, Justification::centredLeft);
        type(g, {292, 79, 390, 30}, right, art.bright, 20, Justification::centredRight);
        type(g, {39, 245, 302, 22}, bottom, axis, 15, Justification::centredLeft);
        type(g, {345, 245, 336, 22}, end, axis, 15, Justification::centredRight);
    }
    virtual void paintMeter(Graphics &g) = 0;
};
} // namespace ctart
