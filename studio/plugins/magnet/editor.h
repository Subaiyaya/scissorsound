// SPDX-License-Identifier: AGPL-3.0-only
using namespace ctart;
static const char *notes[] = {"C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"};
static String noteName(int k) { return k < 0 ? zh("—") : String(notes[k % 12]) + String(k / 12 - 1); }
static String cents(int c) { return (c > 0 ? "+" : String()) + String(c) + zh(" 音分"); }

struct Keys final : Component, SettableTooltipClient {
    Processor &p;
    int heard = -1, goal = -1, cursor = 0, prev = -1;
    bool drawing = false, adding = false;
    unsigned original = 0;
    int oldScale = 0;
    explicit Keys(Processor &proc) : p(proc) {
        setWantsKeyboardFocus(true);
        setMouseCursor(MouseCursor::PointingHandCursor);
        setTooltip(zh("點一下允許或禁用這個音"));
    }
    ~Keys() override { finish(); }
    int val(int i) const { return roundToInt(p.raw[i]->load()); }
    unsigned custom() const {
        unsigned bits = 0;
        for (int i = 0; i < 12; i++)
            bits |= val(i + 2) << i;
        return bits;
    }
    unsigned mask() const { return val(1) ? magnet::scaleMask(val(0), val(1)) : custom(); }
    void write(int i, int v) {
        auto param = p.state.getParameter(p.params[i].id);
        if (val(i) != v)
            param->setValueNotifyingHost(param->convertTo0to1(float(v)));
    }
    static bool black(int i) { return (0x54a >> i) & 1; }
    Box key(int i) const {
        int w[] = {0, 1, 1, 2, 2, 3, 4, 4, 5, 5, 6, 6};
        int x = getWidth() * w[i] / 7;
        return black(i) ? Box(x - 31, 0, 62, 48) : Box(x, 0, getWidth() * (w[i] + 1) / 7 - x, 80);
    }
    int at(Point<int> pt) const {
        for (int b : {1, 0})
            for (int i = 0; i < 12; i++)
                if (black(i) == bool(b) && key(i).contains(pt))
                    return i;
        return -1;
    }
    void paint(Graphics &g) override {
        auto bits = mask();
        for (int b : {0, 1})
            for (int i = 0; i < 12; i++)
                if (black(i) == bool(b)) {
                    Box area = key(i);
                    bool enabled = (bits >> i) & 1, hit = goal >= 0 && goal % 12 == i;
                    Colour fg = b && !hit ? card : ink;
                    g.setColour(ink);
                    g.fillRect(area);
                    g.setColour(hit       ? Colour(0xffa9ddf0)
                                : enabled ? (b ? plot : card)
                                          : Colour(b ? 0xff414449 : 0xffbab6aa));
                    g.fillRect(area.reduced(1));
                    if (!enabled) {
                        Graphics::ScopedSaveState save(g);
                        g.reduceClipRegion(area);
                        g.setColour(fg.withAlpha(.26f));
                        for (int x = area.getX() - 80; x < area.getRight(); x += 8)
                            g.drawLine(x, 80, x + 80, 0, 1);
                    }
                    int x = area.getCentreX(), y = area.getBottom() - 18;
                    if (heard >= 0 && heard % 12 == i) {
                        g.setColour(ctart::signal);
                        g.fillEllipse(float(x - 15), float(y - 14), 30, 28);
                        fg = ink;
                    }
                    type(g, {x - 20, y - 13, 40, 26}, notes[i], fg, 14);
                    if (i == val(0)) {
                        g.setColour(fg);
                        g.fillEllipse(float(x - 25), float(y - 3), 6, 6);
                    }
                    if (hit) {
                        g.setColour(Colour(0xffb3202a));
                        g.drawRoundedRectangle(float(x - 7), 4, 14, 12, 4, 4);
                        g.setColour(Colour(0xffa9ddf0));
                        g.fillRect(x - 4, 12, 8, 7);
                    }
                    if (hasKeyboardFocus(false) && cursor == i) {
                        g.setColour(focus);
                        g.drawRect(area.reduced(3), 2);
                    }
                }
    }
    void begin(int k) {
        if (k < 0)
            return;
        original = custom();
        oldScale = val(1);
        auto bits = mask();
        adding = !(bits >> k & 1);
        drawing = true;
        prev = k;
        p.state.getParameter("scale")->beginChangeGesture();
        for (int i = 0; i < 12; i++)
            write(i + 2, i == k ? adding : (bits >> i) & 1);
        write(1, 0);
        cursor = k;
        repaint();
    }
    void finish(bool cancel = false) {
        if (!drawing)
            return;
        if (cancel) {
            for (int i = 0; i < 12; i++)
                write(i + 2, (original >> i) & 1);
            write(1, oldScale);
        }
        drawing = false;
        p.state.getParameter("scale")->endChangeGesture();
        repaint();
    }
    void mouseDown(const MouseEvent &e) override { begin(at(e.getPosition())); }
    void mouseDrag(const MouseEvent &e) override {
        int k = at(e.getPosition());
        if (!drawing || k < 0)
            return;
        for (int i = jmin(prev, k); i <= jmax(prev, k); i++)
            write(i + 2, adding);
        cursor = prev = k;
        repaint();
    }
    void mouseUp(const MouseEvent &) override { finish(); }
    bool keyPressed(const KeyPress &k) override {
        if (k == KeyPress::escapeKey && drawing) {
            finish(true);
            return true;
        }
        if (k == KeyPress::leftKey || k == KeyPress::rightKey)
            cursor = (cursor + (k == KeyPress::leftKey ? 11 : 1)) % 12;
        else if (k == KeyPress::spaceKey) {
            if (!drawing) {
                begin(cursor);
                finish();
            }
        } else
            return false;
        repaint();
        return true;
    }
};
struct Editor final : AudioProcessorEditor, Timer, KeyListener {
    Processor &p;
    var theme = JSON::parse(String::fromUTF8(themeJSON));
    Print art{"magnet", p.title, theme["tools"]["magnet"], ctBadgeData};
    Cover cover{art};
    TooltipWindow tooltip{this, 600};
    Keys keys;
    TextButton bypass, shift;
    ComboBox root, scale, program;
    std::array<FineSlider, 6> sliders;
    std::array<std::unique_ptr<State::SliderAttachment>, 6> links;
    std::unique_ptr<State::ButtonAttachment> power, blend;
    std::unique_ptr<State::ComboBoxAttachment> keyLink, modeLink;
    float needle = 0, heard = -1, correction = 0;
    int shown = -1, goal = -1, hold = 0;
    double start[6]{};
    explicit Editor(Processor &owner) : AudioProcessorEditor(owner), p(owner), keys(p) {
        setLookAndFeel(&art);
        tooltip.setLookAndFeel(&art);
        setOpaque(true);
        addAndMakeVisible(keys);
        keys.setBounds(18, 303, 724, 80);
        for (auto b : {&bypass, &shift}) {
            addAndMakeVisible(b);
            b->setClickingTogglesState(true);
        }
        power = std::make_unique<State::ButtonAttachment>(p.state, "bypass", bypass);
        blend = std::make_unique<State::ButtonAttachment>(p.state, "shift", shift);
        bypass.setTooltip(zh("比較原音與處理後"));
        shift.setTooltip(zh("開啟或關閉移調"));
        bypass.setBounds(18, 506, 115, 42);
        shift.setBounds(391, 412, 54, 48);
        for (auto b : {&root, &scale, &program})
            addAndMakeVisible(b);
        for (auto n : notes)
            root.addItem(n, root.getNumItems() + 1);
        for (auto n : {"自訂", "大調", "半音階", "自然小調", "和聲小調", "旋律小調", "大調五聲", "小調五聲",
                       "多利安", "藍調"})
            scale.addItem(zh(n), scale.getNumItems() + 1);
        for (int i = 0; i < p.getNumPrograms(); i++)
            program.addItem(p.getProgramName(i), i + 1);
        root.setBounds(191, 506, 88, 42);
        scale.setBounds(333, 506, 145, 42);
        program.setBounds(569, 506, 173, 42);
        root.setTooltip(zh("選擇調性"));
        scale.setTooltip(zh("選擇音階"));
        program.setTooltip(zh("預設組合保留調性與鍵盤"));
        keyLink = std::make_unique<State::ComboBoxAttachment>(p.state, "root", root);
        modeLink = std::make_unique<State::ComboBoxAttachment>(p.state, "scale", scale);
        program.onChange = [this] {
            if (program.getSelectedId())
                p.setCurrentProgram(program.getSelectedId() - 1);
        };
        int x[] = {31, 163, 271, 453, 549, 647};
        for (int i = 0; i < 6; i++) {
            auto &s = sliders[i];
            auto &a = p.params[i < 3 ? 14 + i : 15 + i];
            addAndMakeVisible(s);
            s.setBounds(x[i], 402, i < 3 ? 98 : 89, 78);
            s.setSliderStyle(Slider::LinearHorizontal);
            s.setTextBoxStyle(Slider::TextBoxBelow, false, 88, 23);
            s.setName(zh(a.name));
            s.setTextValueSuffix(" " + zh(a.unit));
            s.setDoubleClickReturnValue(true, a.default_value);
            links[i] = std::make_unique<State::SliderAttachment>(p.state, a.id, s);
            s.configure(a.id, zh(a.unit));
            s.setWantsKeyboardFocus(true);
            s.addKeyListener(this);
            s.onDragStart = [this, i] {
                start[i] = sliders[i].getValue();
                sliders[i].grabKeyboardFocus();
            };
        }
        addAndMakeVisible(cover);
        setSize(760, 560);
        cover.place();
        timerCallback();
        startTimerHz(30);
    }
    ~Editor() override {
        stopTimer();
        for (auto &s : sliders)
            s.removeKeyListener(this);
        tooltip.setLookAndFeel(nullptr);
        setLookAndFeel(nullptr);
    }
    bool keyPressed(const KeyPress &k, Component *c) override {
        if (k != KeyPress::escapeKey)
            return false;
        for (int i = 0; i < 6; i++)
            if (c == &sliders[i] && sliders[i].gesture) {
                sliders[i].setValue(start[i], sendNotificationSync);
                sliders[i].gesture.reset();
                return true;
            }
        return false;
    }
    float meter(int i) const { return p.api.meter(p.h, i); }
    void timerCallback() override {
        heard = meter(5);
        goal = roundToInt(meter(6));
        correction = meter(7);
        if (heard < 0) {
            shown = -1;
            hold = 0;
        } else if (!hold && shown != roundToInt(heard)) {
            shown = roundToInt(heard);
            hold = 3;
        } else if (hold)
            --hold;
        needle += .42625f * ((heard < 0 ? 0 : 100 * (heard - std::round(heard))) - needle);
        keys.heard = shown;
        keys.goal = goal;
        bypass.setButtonText(zh(bypass.getToggleState() ? "原音" : "處理後"));
        shift.setButtonText(zh(shift.getToggleState() ? "開" : "關"));
        int j = p.getCurrentProgram();
        bool changed = false;
        for (int i = 14; i < 21; i++)
            changed |= std::abs(p.raw[i]->load() - p.presets[j].values[i]) > .0001f;
        String label = p.getProgramName(j) + (changed ? zh(" ＊") : String());
        if (program.getText() != label)
            program.setText(label, dontSendNotification);
        if (!cover.getToggleState()) {
            repaint(18, 72, 724, 224);
            keys.repaint();
        }
    }
    void paint(Graphics &g) override {
        art.background(g, getWidth(), getHeight());
        type(g, {137, 506, 54, 42}, zh("調性"), ink, 16);
        type(g, {279, 506, 54, 42}, zh("音階"), ink, 16);
        type(g, {478, 506, 91, 42}, zh("預設組合"), ink, 16);
        const char *labels[] = {"修音速度", "滑音彈性", "長音穩定", "移調", "共振峰", "混合"};
        for (int i = 0; i < 6; i++)
            type(g, sliders[i].getBounds().withHeight(22), zh(labels[i]), ink, 15);
        for (int j = 0; j < 2; j++) {
            int x = j ? 532 : 38;
            g.setColour(ink);
            g.fillRect(x + 4, 109, 190, 140);
            g.setColour(j ? art.bright : card);
            g.fillRect(x, 104, 190, 140);
            g.setColour(ink);
            g.fillRect(x + 13, 144, 164, 2);
            type(g, {x, 108, 190, 34}, zh(j ? "吸到" : "唱到"), ink, 18);
            type(g, {x, 144, 190, 64}, noteName(j ? goal : shown), ink, 44);
            String sub = j ? (goal < 0 ? zh("—") : zh("修正 ") + cents(roundToInt(correction)))
                           : (shown < 0 ? zh("—") : cents(roundToInt((heard - std::round(heard)) * 100)));
            type(g, {x, 205, 190, 30}, sub, art.accent, 17);
        }
        float pull = goal < 0 || heard < 0 ? 0 : jlimit(0.f, 1.f, (25 - std::abs(goal - heard) * 100) / 20);
        for (int i = -12; i <= 12; i++) {
            float a = i * .227f, r = 84 + (1 - pull) * (i % 3) * 4;
            Graphics::ScopedSaveState save(g);
            g.addTransform(AffineTransform::rotation(a, 380, 184));
            g.setColour(pull > .99f ? ctart::signal : (i % 3 ? axis : art.bright));
            g.fillRect(375.f, 184 - r, 10.f, i % 3 ? 13.f : 19.f);
        }
        g.setColour(art.bright);
        g.drawEllipse(317, 121, 126, 126, 1.5f);
        {
            Graphics::ScopedSaveState save(g);
            g.addTransform(AffineTransform::rotation(needle * .05448f, 380, 184));
            g.setColour(ctart::signal);
            g.fillRect(377, 121, 6, 26);
            g.fillEllipse(374, 137, 12, 12);
        }
        type(g, {317, 151, 126, 64}, shown < 0 ? zh("—") : String(notes[shown % 12]), card, 48);
        if (shown >= 0)
            type(g, {388, 201, 39, 28}, String(shown / 12 - 1), art.bright, 20);
        type(g, {262, 232, 62, 24}, "-50", axis, 13);
        type(g, {436, 232, 62, 24}, "+50", axis, 13);
        type(g, {34, 260, 150, 26}, zh("延遲  10 ms"), axis, 15, Justification::centredLeft);
        if (heard < 0)
            type(g, {190, 262, 380, 28}, zh("先唱一句，看看磁鐵吸到哪個音"), card, 15);
        type(g, {531, 248, 176, 21}, zh("輸入  ") + ctart::db(meter(0)) + " dBFS", axis, 14,
             Justification::centredRight);
        type(g, {531, 267, 176, 21}, zh("輸出  ") + ctart::db(meter(1)) + " dBFS", axis, 14,
             Justification::centredRight);
    }
};
AudioProcessorEditor *Processor::createEditor() { return new Editor(*this); }
