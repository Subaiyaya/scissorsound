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
        setTooltip(zh("點琴鍵選要用的音，劃掉的音不會被吸過去"));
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
// 右上角的小紙片按鈕：語言代碼，或全螢幕箭頭。
struct Chip final : Button {
    bool arrows;
    explicit Chip(const String &name, bool full) : Button(name), arrows(full) {
        setTooltip(name);
        setMouseCursor(MouseCursor::PointingHandCursor);
    }
    void paintButton(Graphics &g, bool hover, bool down) override {
        Box b = getLocalBounds().withTrimmedRight(2).withTrimmedBottom(3);
        g.setColour(ink);
        g.fillRect(b.translated(2, 3));
        if (down)
            b.translate(1, 2);
        g.setColour(hover ? ctart::signal : card);
        g.fillRect(b);
        g.setColour(hasKeyboardFocus(true) ? focus : ink);
        g.drawRect(b, 2);
        if (!arrows) {
            type(g, b, getButtonText(), ink, 16);
            return;
        }
        auto c = b.toFloat().getCentre();
        const bool in = getToggleState();
        g.setColour(ink);
        for (float sx : {-1.f, 1.f})
            for (float sy : {-1.f, 1.f}) {
                Point<float> corner(c.x + sx * (in ? 3.f : 10.f), c.y + sy * (in ? 3.f : 8.f));
                float k = in ? 1.f : -1.f;
                g.fillRect(Rectangle<float>(corner, corner.translated(sx * k * 6, sy * 2.5f * k)));
                g.fillRect(Rectangle<float>(corner, corner.translated(sx * 2.5f * k, sy * k * 6)));
            }
    }
};
// 固定 760 × 560 的紙面。放大縮小由外層整張等比處理，排版不會跟著變。
struct Board final : Component, Timer, KeyListener {
    static constexpr int W = 760, H = 560;
    Processor &p;
    var theme = JSON::parse(String::fromUTF8(themeJSON));
    Print art{"magnet", p.title, theme["tools"]["magnet"], ctBadgeData};
    Cover cover{art};
    TooltipWindow tooltip{this, 600};
    Keys keys;
    TextButton bypass, shift;
    Chip tongue{zh("語言"), false}, expand{zh("全螢幕，Esc 離開"), true};
    std::function<void()> onExpand;
    std::vector<std::pair<Component *, const char *>> notesFor;
    String hint;
    Image sticker;
    bool dragging[6]{};
    ComboBox root, scale, program;
    std::array<FineSlider, 6> sliders;
    std::array<std::unique_ptr<State::SliderAttachment>, 6> links;
    std::unique_ptr<State::ButtonAttachment> power, blend;
    std::unique_ptr<State::ComboBoxAttachment> keyLink, modeLink;
    float needle = 0, heard = -1, correction = 0;
    int shown = -1, goal = -1, hold = 0;
    double start[6]{};
    bool shiftOn = false;
    explicit Board(Processor &owner) : p(owner), keys(p) {
        setLookAndFeel(&art);
        tooltip.setLookAndFeel(&art);
        setOpaque(true);
        setDensity(2);
        addAndMakeVisible(keys);
        keys.setBounds(18, 303, 724, 80);
        tongue.setButtonText(zh2(magnetlang::langs[magnetlang::current].chip));
        tongue.setBounds(646, 16, 42, 34);
        expand.setBounds(692, 16, 42, 34);
        addAndMakeVisible(tongue);
        addAndMakeVisible(expand);
        tongue.onClick = [this] { pickLanguage(); };
        expand.onClick = [this] {
            if (onExpand)
                onExpand();
        };
        for (auto b : {&bypass, &shift}) {
            addAndMakeVisible(b);
            b->setClickingTogglesState(true);
        }
        power = std::make_unique<State::ButtonAttachment>(p.state, "bypass", bypass);
        blend = std::make_unique<State::ButtonAttachment>(p.state, "shift", shift);
        bypass.setTooltip(zh("按一下比較原音和修好的聲音"));
        shift.setTooltip(zh("移調、共振峰、混合的總開關"));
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
        root.setTooltip(zh("歌的主音，不確定就先把音階選成半音階"));
        scale.setTooltip(zh("只吸到這個音階裡的音，選對了最不容易吸錯"));
        program.setTooltip(zh("選最像你的用法，調性和琴鍵不會被改掉"));
        keyLink = std::make_unique<State::ComboBoxAttachment>(p.state, "root", root);
        modeLink = std::make_unique<State::ComboBoxAttachment>(p.state, "scale", scale);
        program.onChange = [this] {
            if (program.getSelectedId())
                p.setCurrentProgram(program.getSelectedId() - 1);
        };
        int x[] = {31, 163, 271, 450, 542, 636};
        const char *says[] = {"越小吸得越快，0 就是電音感，越大越自然", "越大越保留滑音和轉音，越小越貼著音準",
                              "長音要多穩，越大抖音越少",               "整體升高或降低幾個半音，12 是一個八度",
                              "改聲音粗細，往左厚、往右細，音高不變",   "移調聲要放多少，拉低就像多疊一軌"};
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
                dragging[i] = true;
            };
            s.onDragEnd = [this, i] { dragging[i] = false; };
            // 動了移調或共振峰卻沒聲音變化最讓人困惑，所以順手把總開關打開。
            if (i == 3 || i == 4)
                s.onValueChange = [this, i] {
                    if (dragging[i] && sliders[i].getValue() != 0 && !shift.getToggleState())
                        shift.setToggleState(true, sendNotificationSync);
                };
            notesFor.push_back({&s, says[i]});
        }
        notesFor.insert(notesFor.end(), {{&keys, "點琴鍵選要用的音，劃掉的音不會被吸過去"},
                                         {&root, "歌的主音，不確定就先把音階選成半音階"},
                                         {&scale, "只吸到這個音階裡的音，選對了最不容易吸錯"},
                                         {&program, "選最像你的用法，調性和琴鍵不會被改掉"},
                                         {&bypass, "按一下比較原音和修好的聲音"},
                                         {&shift, "移調、共振峰、混合的總開關"}});
        addAndMakeVisible(cover);
        setSize(W, H);
        cover.place();
        timerCallback();
        startTimerHz(30);
    }
    static String zh2(const char *s) { return String::fromUTF8(s); }
    void pickLanguage() {
        PopupMenu menu;
        menu.setLookAndFeel(&art);
        for (int i = 0; i < magnetlang::count; ++i)
            menu.addItem(i + 1, zh2(magnetlang::langs[i].name), true, i == magnetlang::current);
        // 外層的計時器看到語言變了，會重建整張紙面。
        menu.showMenuAsync(PopupMenu::Options().withTargetComponent(tongue), [](int i) {
            if (i > 0)
                magnetlang::choose(i - 1);
        });
    }
    void setDensity(float x) {
        art.setDensity(x);
        const int n = roundToInt(96 * x);
        sticker = Image(Image::ARGB, n, n, true, SoftwareImageType());
        Graphics g(sticker);
        g.addTransform(AffineTransform::scale(x));
        art.sticker(g, {7, 7, 82, 82}, .95f); // 磁極朝向中央光環
        repaint();
    }
    ~Board() override {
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
        if (shiftOn != shift.getToggleState()) {
            shiftOn = !shiftOn;
            repaint(385, 391, 357, 94);
        }
        hint = {};
        for (auto &[c, text] : notesFor)
            if (c->isMouseOverOrDragging(true))
                hint = zh(text);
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
            type(g, sliders[i].getBounds().withHeight(22), zh(labels[i]),
                 i > 2 && !shift.getToggleState() ? ink.withAlpha(.5f) : ink, 15);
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
        g.setImageResamplingQuality(Graphics::highResamplingQuality);
        g.drawImage(sticker, Rectangle<float>(664, 60, 96, 96));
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
        if (hint.isNotEmpty() || heard < 0)
            type(g, {150, 264, 440, 26}, hint.isNotEmpty() ? hint : zh("先唱一句，看看磁鐵吸到哪個音"),
                 hint.isNotEmpty() ? ctart::signal : card, 14);
        type(g, {531, 248, 176, 21}, zh("輸入  ") + ctart::db(meter(0)) + " dBFS", axis, 14,
             Justification::centredRight);
        type(g, {531, 267, 176, 21}, zh("輸出  ") + ctart::db(meter(1)) + " dBFS", axis, 14,
             Justification::centredRight);
    }
};
// 把紙面等比置中，多出來的地方用剪紙補滿。平常放在宿主視窗裡，全螢幕時整個搬到桌面上。
struct Stage final : Component, Timer {
    Processor &p;
    std::unique_ptr<Board> board;
    std::function<void()> onExpand;
    Image edge;
    int lang = -1;
    explicit Stage(Processor &owner) : p(owner) {
        setOpaque(true);
        setWantsKeyboardFocus(true);
        rebuild();
        startTimerHz(10);
    }
    ~Stage() override { stopTimer(); }
    float fit() const { return jmin(getWidth() / float(Board::W), getHeight() / float(Board::H)); }
    void rebuild() {
        const bool full = board && board->expand.getToggleState();
        board = std::make_unique<Board>(p);
        lang = magnetlang::current;
        board->expand.setToggleState(full, dontSendNotification);
        board->onExpand = [this] {
            if (onExpand)
                onExpand();
        };
        addAndMakeVisible(*board);
        resized();
    }
    // 拖拉中先沿用舊底圖，停手後再照實際倍率重印一次。
    void sharpen() {
        if (getWidth() < 1)
            return;
        float dpi = 1;
        if (getPeer())
            if (auto *screen = Desktop::getInstance().getDisplays().getDisplayForRect(getScreenBounds()))
                dpi = float(screen->scale);
        const float outer = Component::getApproximateScaleFactorForComponent(this);
        const float x = jlimit(2.f, 4.f, fit() * outer * dpi);
        if (std::abs(board->art.getDensity() - x) > .01f)
            board->setDensity(x);
        const auto hole = board->getBounds().transformedBy(board->getTransform());
        if (jmax(hole.getX(), hole.getY()) > 2) {
            const float k = jlimit(1.f, 2.f, outer * dpi);
            edge = Image(Image::RGB, roundToInt(getWidth() * k), roundToInt(getHeight() * k), false, SoftwareImageType());
            Graphics g(edge);
            g.addTransform(AffineTransform::scale(k));
            board->art.margins(g, getWidth(), getHeight(), hole, fit());
        }
        repaint();
    }
    void resized() override {
        if (!board || getWidth() < 1)
            return;
        const float s = fit();
        board->setTransform(AffineTransform::scale(s).translated((getWidth() - Board::W * s) * .5f,
                                                                 (getHeight() - Board::H * s) * .5f));
        edge = {};
        settle = 2;
    }
    int settle = 0;
    void timerCallback() override {
        if (lang != magnetlang::current)
            rebuild();
        if (settle && !--settle)
            sharpen();
    }
    void paint(Graphics &g) override {
        g.fillAll(paper);
        if (edge.isValid())
            g.drawImage(edge, getLocalBounds().toFloat(), RectanglePlacement::stretchToFit);
    }
    bool keyPressed(const KeyPress &k) override {
        if (k != KeyPress::escapeKey || !board->expand.getToggleState() || !onExpand)
            return false;
        onExpand();
        return true;
    }
    void userTriedToCloseWindow() override {
        if (board->expand.getToggleState() && onExpand)
            onExpand();
    }
};
struct Editor final : AudioProcessorEditor {
    Stage stage;
    bool full = false;
    explicit Editor(Processor &owner) : AudioProcessorEditor(owner), stage(owner) {
        setOpaque(true);
        addAndMakeVisible(stage);
        SafePointer<Editor> self(this);
        stage.onExpand = [self] {
            MessageManager::callAsync([self] {
                if (self)
                    const_cast<Editor *>(self.getComponent())->toggleFull();
            });
        };
        int w = Board::W, h = Board::H;
        if (magnetlang::prefs().existsAsFile()) {
            auto file = magnetlang::open();
            w = file->getIntValue("magnetWidth", w);
            h = file->getIntValue("magnetHeight", h);
        }
        if (auto *screen = Desktop::getInstance().getDisplays().getPrimaryDisplay()) {
            w = jmin(w, screen->userArea.getWidth() - 40);
            h = jmin(h, screen->userArea.getHeight() - 90);
        }
        setResizable(true, true);
        setResizeLimits(532, 392, 3840, 2830);
        setSize(jmax(w, 532), jmax(h, 392));
        opened = getBounds();
        stage.sharpen();
    }
    ~Editor() override {
        if (full)
            toggleFull();
        // 只有真的改過大小才寫偏好檔。
        if (getWidth() != opened.getWidth() || getHeight() != opened.getHeight()) {
            auto file = magnetlang::open();
            file->setValue("magnetWidth", getWidth());
            file->setValue("magnetHeight", getHeight());
            file->save();
        }
    }
    Box opened;
    // 不靠宿主配合，直接把紙面搬到自己的無框視窗，任何宿主都能全螢幕。
    void toggleFull() {
        full = !full;
        stage.board->expand.setToggleState(full, dontSendNotification);
        if (full) {
            auto *screen = Desktop::getInstance().getDisplays().getDisplayForRect(getScreenBounds());
            const auto area = screen ? screen->totalArea : getScreenBounds();
            removeChildComponent(&stage);
            stage.setName(processor.getName());
            stage.addToDesktop(ComponentPeer::windowAppearsOnTaskbar);
            stage.setBounds(area);
            stage.setVisible(true);
            stage.toFront(true);
            stage.grabKeyboardFocus();
        } else {
            stage.removeFromDesktop();
            addAndMakeVisible(stage);
            stage.toBack();
            resized();
        }
        repaint();
    }
    void mouseUp(const MouseEvent &) override {
        if (full)
            toggleFull();
    }
    void resized() override {
        if (!full)
            stage.setBounds(getLocalBounds());
    }
    void paint(Graphics &g) override {
        g.fillAll(paper);
        if (full) {
            const auto note = getLocalBounds().withSizeKeepingCentre(jmin(getWidth() - 60, 460), 96);
            stage.board->art.margins(g, getWidth(), getHeight(), note, 1);
            type(g, note, zh("正在全螢幕顯示，點這裡收回來"), ink, 18);
        }
    }
};
AudioProcessorEditor *Processor::createEditor() { return new Editor(*this); }
