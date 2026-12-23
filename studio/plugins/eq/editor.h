// SPDX-License-Identifier: AGPL-3.0-only
// Included in the equi namespace.
using namespace barber;
using Complex = std::complex<double>;

// Transfer function of the same two state updates used by the audio thread.
inline double response(const Coeff &c, Complex z) {
    auto plus = z + 1., minus = z - 1., both = plus * minus;
    return std::abs(c[1] * (c[0] * both + c[4] * plus - c[3] * c[2] * minus) /
                    (both + c[1] * (plus - c[2] * c[2] * minus)));
}
struct Spectrum {
    static constexpr unsigned N = Processor::fftSize;
    std::array<float, N / 2> amplitude{};
    std::array<std::complex<float>, N> fft{};
    unsigned last = 0;
    void update(Processor &p) {
        auto head = p.head.load(std::memory_order_acquire);
        for (auto &a : amplitude)
            a *= .84f;
        if (head == last)
            return;
        last = head;
        // Compare channel magnitudes, so opposite polarity never hides a signal.
        for (auto &channel : p.ring) {
            unsigned j = 0;
            for (unsigned i = 0; i < N; ++i) {
                auto x = channel[(head + i) % N].load(std::memory_order_relaxed);
                fft[j] = x * (.5f - .5f * std::cos(MathConstants<float>::twoPi * i / N));
                unsigned k = N >> 1;
                while (j & k) {
                    j ^= k;
                    k >>= 1;
                }
                j ^= k;
            }
            for (unsigned n = 2; n <= N; n *= 2) {
                auto step = std::polar(1.f, -MathConstants<float>::twoPi / n);
                for (unsigned start = 0; start < N; start += n) {
                    std::complex<float> w(1);
                    for (unsigned i = start; i < start + n / 2; ++i) {
                        auto odd = fft[i + n / 2] * w;
                        fft[i + n / 2] = fft[i] - odd;
                        fft[i] += odd;
                        w *= step;
                    }
                }
            }
            for (unsigned i = 1; i < N / 2; ++i)
                amplitude[i] = jmax(amplitude[i], 4.f * std::abs(fft[i]) / N);
        }
    }
};

struct Editor final : AudioProcessorEditor, private Timer {
    Processor &p;
    Spectrum spectrum;
    var theme = JSON::parse(String::fromUTF8(themeJSON));
    Colour color(const char *key, bool local = false) {
        auto source = local ? theme["tools"]["eq"] : theme["colors"];
        return Colour::fromString("ff" + source.getProperty(key, "#555555").toString().substring(1));
    }
    Colour ink = color("ink"), paper = color("paper"), card = color("card"), plot = color("plot"),
           axis = color("axis"), grid = color("grid"), accent = color("accent", true),
           mint = color("track", true), hot = color("yellow"), red = color("red");
    ctart::Print art{"eq",p.title,theme["tools"]["eq"],ctBadgeData};
    ctart::Cover cover{art};
    TextButton bypass, solo, more, remove;
    ComboBox shape;
    TooltipWindow tooltip{this,450};
    std::array<ctart::FineSlider, 5> sliders;
    std::array<std::unique_ptr<State::SliderAttachment>, 5> links;
    std::unique_ptr<State::ButtonAttachment> bypassLink;
    int selected = -1, drag = -1;
    Point<float> offset,lastPointer,dragPoint;
    int hotNode=-1,lockedAxis=0;
    double qUntil=0;
    void mouseMove(const MouseEvent& e)override{
        int next=hit(e.position);
        if(next!=hotNode){hotNode=next;repaint();}
        setMouseCursor(next<0?MouseCursor::NormalCursor:MouseCursor::PointingHandCursor);
    }
    void mouseExit(const MouseEvent&)override{hotNode=-1;repaint();}
    void bandAction(int choice){
        if(selected<0)return;
        if(choice==1)solo.onClick();
        if(choice==2)for(int k=Hz;k<Stride;++k)set(selected+k,p.params[selected+k].default_value);
        if(choice==3)erase();
        if(choice>=10&&choice<15)set(selected+Type,float(choice-10));
        refresh();repaint();
    }
    Rectangle<float> graph() const { return {52, 114, float(getWidth() - 84), float(getHeight() - 260)}; }
    float get(int i) const { return p.raw[i]->load(); }
    RangedAudioParameter *param(int i) { return p.state.getParameter(p.params[i].id); }
    void set(int i, float v, bool once = true) {
        auto *a = param(i);
        if (once)
            a->beginChangeGesture();
        a->setValueNotifyingHost(a->convertTo0to1(v));
        if (once)
            a->endChangeGesture();
    }
    float fx(float f) const {
        return graph().getX() + graph().getWidth() * std::log(f / 20.f) / std::log(1000.f);
    }
    float yf(float g) const { return graph().getCentreY() - graph().getHeight() * g / 36; }
    float hz(float x) const {
        return 20 * std::pow(1000.f, jlimit(0.f, 1.f, (x - graph().getX()) / graph().getWidth()));
    }
    float db(float y) const {
        return jlimit(-18.f, 18.f, (graph().getCentreY() - y) * 36 / graph().getHeight());
    }
    Point<float> node(int i) const { return {fx(get(i + Hz)), yf(get(i + Type) >= 3 ? 0 : get(i + Gain))}; }
    int hit(Point<float> pos) const {
        int best = -1;
        float d = 16;
        for (int i = 0; i < Solo; i += Stride)
            if (get(i + On)) {
                auto dist = node(i).getDistanceFrom(pos);
                if (dist < d) {
                    best = i;
                    d = dist;
                }
            }
        return best;
    }
    explicit Editor(Processor &owner) : AudioProcessorEditor(owner), p(owner) {
        setLookAndFeel(&art);
        for (auto *b : {&bypass, &more, &solo, &remove}) {
            addAndMakeVisible(b);
            b->setColour(TextButton::buttonColourId, accent);
            b->setColour(TextButton::buttonOnColourId, red);
            b->setColour(TextButton::textColourOffId, card);
            b->setColour(TextButton::textColourOnId, card);
        }
        bypass.setButtonText(String::fromUTF8("原音"));
        bypass.setClickingTogglesState(true);
        bypassLink = std::make_unique<State::ButtonAttachment>(p.state, "bypass", bypass);
        solo.onClick = [this] {
            if (get(Solo) > 0)
                set(Solo, 0);
            else if (selected >= 0)
                set(Solo, float(selected / Stride + 1));
            refresh();
        };
        more.setButtonText(String::fromUTF8("動態"));
        more.setClickingTogglesState(true);
        more.onClick = [this] { refresh(); };
        remove.setButtonText(String::fromUTF8("刪除"));
        remove.onClick = [this] { erase(); };
        addAndMakeVisible(shape);
        for (auto *name : {"鐘形", "低架", "高架", "低切", "高切"})
            shape.addItem(String::fromUTF8(name), shape.getNumItems() + 1);
        shape.setColour(ComboBox::backgroundColourId, accent);
        shape.setColour(ComboBox::textColourId, card);
        shape.onChange = [this] {
            if (selected >= 0)
                set(selected + Type, float(shape.getSelectedItemIndex()));
            refresh();
        };
        for (auto &s : sliders) {
            addAndMakeVisible(s);
            s.setSliderStyle(Slider::LinearHorizontal);
            s.setTextBoxStyle(Slider::TextBoxBelow, false, 112, 23);
            s.setColour(Slider::textBoxTextColourId, ink);
            s.setColour(Slider::textBoxBackgroundColourId, card);
            s.setColour(Slider::trackColourId, accent);
            s.setColour(Slider::thumbColourId, accent);
            s.setColour(Slider::backgroundColourId, mint);
        }
        addAndMakeVisible(cover);
        tooltip.setLookAndFeel(&art);
        shape.setTooltip(ctart::zh("選擇頻段濾波形狀"));
        for(auto* b:{&bypass,&more,&solo,&remove})b->setTooltip(b->getButtonText()+ctart::zh("，點一下執行"));
        setWantsKeyboardFocus(true);
        setResizable(true, true);
        setResizeLimits(800, 450, 1500, 940);
        setSize(920, 544);
        select(-1);
        startTimerHz(45);
    }
    ~Editor() override {
        stopTimer();
        setLookAndFeel(nullptr);
        endDrag();
    }
    int lastFooter = -1;
    void refresh() {
        bool has = selected >= 0, cut = has && get(selected + Type) >= 3;
        int listening = int(get(Solo));
        solo.setVisible(has || listening);
        solo.setToggleState(listening != 0, dontSendNotification);
        solo.setButtonText(listening ? String::fromUTF8("結束獨聽 ") + String(listening)
                                     : String::fromUTF8("獨聽"));
        remove.setVisible(has);
        more.setVisible(has && !cut);
        shape.setVisible(has);
        if (has)
            shape.setSelectedItemIndex(int(get(selected + Type)), dontSendNotification);
        for (int i = 0; i < 5; ++i)
            sliders[i].setVisible(has && (i < 3 || (!cut && more.getToggleState())) && !(cut && i == 1));
        const int footer = (selected + 1)*4 + (cut ? 2 : 0) + int(more.getToggleState());
        if (footer != lastFooter) {
            lastFooter = footer;
            repaint(12, getHeight() - 96, getWidth() - 24, 88);
        }
        repaint(12, 70, getWidth() - 24, getHeight() - 174);
    }
    void select(int i) {
        selected = i;
        for (int k = 0; k < 5; ++k) {
            links[k].reset();
            if (i < 0)
                continue;
            auto &desc = p.params[i + Hz + k];
            auto &s = sliders[k];
            s.setTextValueSuffix(String(" ") + String::fromUTF8(desc.unit));
            links[k] = std::make_unique<State::SliderAttachment>(p.state, desc.id, s);
            s.setName(ctart::zh(desc.name));s.configure(desc.id,ctart::zh(desc.unit));
        }
        if (i >= 0 && get(Solo) > 0 && int(get(Solo)) != i / Stride + 1)
            set(Solo, float(i / Stride + 1));
        refresh();
        repaint();
    }
    void resized() override {
        cover.place();
        int w = getWidth(), y = getHeight() - 86;
        bypass.setBounds(w - 108, 21, 80, 33);
        solo.setBounds(w - 225, 21, 109, 33);
        shape.setBounds(22, y + 20, 91, 32);
        int sw = (w - 232) / 5;
        for (int k = 0; k < 5; ++k)
            sliders[k].setBounds(120 + sw * k, y + 19, sw - 6, 51);
        more.setBounds(w - 106, y, 82, 32);
        remove.setBounds(w - 106, y + 37, 82, 32);
    }
    void timerCallback() override {
        spectrum.update(p);
        if (selected >= 0 && !get(selected + On)) {
            endDrag();
            select(-1);
        }
        if (!cover.getToggleState()) refresh();
    }
    void erase() {
        if (selected < 0)
            return;
        endDrag();
        if (int(get(Solo)) == selected / Stride + 1)
            set(Solo, 0);
        set(selected + On, 0);
        select(-1);
    }
    void endDrag() {
        if (drag < 0)
            return;
        param(drag + Hz)->endChangeGesture();
        param(drag + Gain)->endChangeGesture();
        drag = -1;
    }
    void mouseDown(const MouseEvent &e) override {
        endDrag();
        if (!graph().expanded(13).contains(e.position))
            return;
        int i = hit(e.position);
        select(i);
        if (i < 0)
            return;
        if (e.mods.isPopupMenu()) {
            PopupMenu menu,shapes;menu.setLookAndFeel(&art);
            for(int j=0;j<shape.getNumItems();++j)shapes.addItem(10+j,shape.getItemText(j),true,j==int(get(i+Type)));
            menu.addSubMenu(ctart::zh("形狀"),shapes);menu.addItem(1,ctart::zh("獨聽"));
            menu.addItem(2,ctart::zh("重設"));menu.addItem(3,ctart::zh("刪除"));
            if(!getPeer())return;
            menu.showMenuAsync(PopupMenu::Options().withTargetComponent(this),[safe=Component::SafePointer<Editor>(this),i](int choice){
                if(safe&&safe->selected==i&&choice)safe->bandAction(choice);
            });return;
        }
        lastPointer=e.position;dragPoint=node(i);lockedAxis=0;
        setMouseCursor(MouseCursor::DraggingHandCursor);
        drag = i;
        param(i + Hz)->beginChangeGesture();
        param(i + Gain)->beginChangeGesture();
    }
    void mouseDoubleClick(const MouseEvent &e) override {
        if (!graph().contains(e.position) || e.mods.isPopupMenu())
            return;
        endDrag();
        int i = hit(e.position);
        if (i >= 0) {
            set(i + Gain, 0);
            set(i + Q, 1);
            return;
        }
        for (i = 0; i < Solo; i += Stride)
            if (!get(i + On)) {
                set(i + Hz, hz(e.position.x));
                set(i + Gain, db(e.position.y));
                for (int k = Q; k < Stride; ++k)
                    set(i + k, p.params[i + k].default_value);
                set(i + On, 1);
                select(i);
                return;
            }
    }
    void mouseDrag(const MouseEvent &e) override {
        if (drag < 0)
            return;
        auto movement=e.position-lastPointer;lastPointer=e.position;
        if(!e.mods.isCtrlDown())lockedAxis=0;
        else if(!lockedAxis&&movement!=Point<float>())lockedAxis=std::abs(movement.x)>=std::abs(movement.y)?1:2;
        if(lockedAxis==1)movement.y=0;
        if(lockedAxis==2)movement.x=0;
        dragPoint=graph().getConstrainedPoint(dragPoint+movement*(e.mods.isShiftDown()?.1f:1.f));
        auto pt=dragPoint;
        if(lockedAxis!=2)set(drag + Hz, hz(pt.x), false);
        if (lockedAxis!=1 && get(drag + Type) < 3)
            set(drag + Gain, db(pt.y), false);
        repaint();
    }
    void mouseUp(const MouseEvent &e) override { endDrag();mouseMove(e);repaint(); }
    void mouseWheelMove(const MouseEvent &e, const MouseWheelDetails &wheel) override {
        if (!graph().expanded(13).contains(e.position))
            return;
        int i = hit(e.position);
        if (i < 0)
            i = selected;
        if (i < 0)
            return;
        if (i != selected)
            select(i);
        qUntil=Time::getMillisecondCounterHiRes()+950;repaint();
        set(i + Q,
            jlimit(.25f, 12.f, get(i + Q) * std::exp(wheel.deltaY * (e.mods.isShiftDown() ? .22f : 1.2f))));
    }
    bool keyPressed(const KeyPress &key) override {
        if (selected < 0)
            return false;
        int code = key.getKeyCode();
        if (code == KeyPress::deleteKey || code == KeyPress::backspaceKey)
            erase();
        else if (code == KeyPress::leftKey || code == KeyPress::rightKey)
            set(selected + Hz,
                get(selected + Hz) * std::pow(2.f, (code == KeyPress::leftKey ? -1.f : 1.f) / (key.getModifiers().isShiftDown()?12:120)));
        else if (code == KeyPress::upKey || code == KeyPress::downKey)
            set(selected + Gain, get(selected + Gain) + (code == KeyPress::upKey ? .1f : -.1f)*(key.getModifiers().isShiftDown()?10:1));
        else
            return false;
        return true;
    }
    void paint(Graphics &g) override;
};
AudioProcessorEditor *Processor::createEditor() {
    return new Editor(*this);
}

#include "paint.h"
