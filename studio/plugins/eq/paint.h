// SPDX-License-Identifier: AGPL-3.0-only
void Editor::paint(Graphics &g) {
    const int width = getWidth(), height = getHeight();
    auto text = [&](String s, int x, int y, int w, int h, Justification j = Justification::centred) {
        g.drawFittedText(s, x, y, w, h, j, 1);
    };
    auto zh = [](const char *t) { return String::fromUTF8(t); };
    art.background(g, width, height);
    g.setFont(ctart::face(16.f));
    auto area = graph();
    int count = 0;
    if (g.clipRegionIntersects({12, 70, width - 24, height - 174})) {
        g.setColour(plot);
        g.fillRect(12, 70, width - 24, height - 174);
        const double sr = p.rate.load();
        for (int f : {20,  30,  40,  50,   60,   70,   80,   90,   100,  200,  300,  400,  500,   600,
                      700, 800, 900, 1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000, 9000, 10000, 20000}) {
            int x = int(fx(float(f)));
            g.setColour(grid);
            g.drawVerticalLine(x, area.getY(), area.getBottom());
            if (f == 20 || f == 50 || f == 100 || f == 200 || f == 500 || f == 1000 || f == 2000 || f == 5000 ||
                f == 10000 || f == 20000) {
                g.setColour(axis);
                text(f < 1000 ? String(f) : String(f / 1000) + "k", x - 20, int(area.getBottom()) + 11, 40, 22);
            }
        }
        for (int d = -18; d <= 18; d += 6) {
            int y = int(yf(float(d)));
            g.setColour(d ? grid : axis);
            g.drawHorizontalLine(y, area.getX(), area.getRight());
            g.setColour(axis);
            text(String(d), 14, y - 10, 34, 20);
        }
        count = 0;
        Coeff coeff[Bands]{}, dynamic[Bands]{};
        bool moving = false;
        for (int i = 0; i < Solo; i += Stride)
            if (get(i + On)) {
                double delta = p.api.meter(p.h, CT_METERS + i / Stride);
                moving |= std::abs(delta) > .04;
                coeff[count] = design(int(get(i + Type)), get(i + Hz) / sr, get(i + Gain), get(i + Q));
                dynamic[count++] = design(int(get(i + Type)), get(i + Hz) / sr,
                                          jlimit(-30., 24., get(i + Gain) + delta), get(i + Q));
            }
        {
            Graphics::ScopedSaveState guard(g);
            g.reduceClipRegion(area.toNearestInt());
            Path trace, line, live;
            trace.startNewSubPath(area.getX(), area.getBottom());
            int previous = 1;
            for (int x = int(area.getX()); x <= area.getRight(); ++x) {
                float f = hz(float(x));
                int bin = jlimit(1, int(Spectrum::N / 2 - 1), int(std::round(f * Spectrum::N / sr)));
                float v = spectrum.amplitude[bin];
                for (int k = previous; k < bin; ++k)
                    v = jmax(v, spectrum.amplitude[k]);
                previous = bin;
                trace.lineTo(float(x),
                             area.getBottom() -
                                 area.getHeight() * jlimit(0.f, 1.f, 1 + Decibels::gainToDecibels(v) / 90));
                Complex z = std::polar(1., MathConstants<double>::twoPi * f / sr);
                for (int k = 0; k <= (moving ? 1 : 0); ++k) {
                    auto &path = k ? live : line;
                    double a = 1;
                    for (int j = 0; j < count; ++j)
                        a *= response(k ? dynamic[j] : coeff[j], z);
                    auto y = yf(float(Decibels::gainToDecibels(a)));
                    if (x == int(area.getX()))
                        path.startNewSubPath(float(x), y);
                    else
                        path.lineTo(float(x), y);
                }
            }
            trace.lineTo(area.getBottomRight());
            trace.closeSubPath();
            g.setColour(mint.withAlpha(.24f));
            g.fillPath(trace);
            g.setColour(mint);
            g.strokePath(line, PathStrokeType(2.5f));
            if (moving) {
                g.setColour(hot);
                g.strokePath(live, PathStrokeType(1.8f));
            }
        }
        for (int i = 0; i < Solo; i += Stride)
            if (get(i + On)) {
                auto pt = node(i);
                g.setColour(i == selected ? hot : mint);
                float radius=hotNode==i?13.f:10.f;
                g.fillEllipse(pt.x-radius,pt.y-radius,2*radius,2*radius);
                g.setColour(plot);
                text(String(i / Stride + 1), int(pt.x) - 10, int(pt.y) - 10, 20, 20);
            }
        if(selected>=0&&(drag>=0||Time::getMillisecondCounterHiRes()<qUntil)){
            auto pt=node(selected).roundToInt();
            auto box=Rectangle<int>(164,26).withCentre(pt.translated(0,pt.y<area.getY()+46?32:-32)).constrainedWithin(area.getSmallestIntegerContainer());
            g.setColour(card);g.fillRect(box);g.setColour(ink);g.drawRect(box,2);
            ctart::type(g,box,drag>=0?String(get(selected+Hz),1)+" Hz  "+String(get(selected+Gain),1)+" dB":"Q "+String(get(selected+Q),2),ink,14);
        }
        if (count == 0)
            art.guide(g, {width / 2 - 170, roundToInt(area.getY() + area.getHeight() * .25f) - 16, 340, 32},
                      p.api.meter(p.h, CT_INPUT_DB));
        else
            art.guide(g, {width / 2 - 60, 73, 245, 30}, p.api.meter(p.h, CT_INPUT_DB));
        String heading = selected < 0 ? zh("輸入頻譜")
                                      : zh("第 ") + String(selected / Stride + 1) + zh(" 頻段    ") +
                                            String(get(selected + Hz), 0) + " Hz";
        if (selected >= 0 && get(selected + Type) < 3)
            heading += "    /    " + String(get(selected + Gain), 1) + " dB";
        ctart::type(g, {32, 73, width - 325, 30}, heading, card, 21, Justification::centredLeft);
        ctart::type(g, {width - 285, 73, 250, 30},
                    zh("輸出  ") + ctart::db(p.api.meter(p.h, CT_OUTPUT_DB)) + " dBFS", mint, 21,
                    Justification::centredRight);
    } else {
        for (int i = 0; i < Solo; i += Stride)
            if (get(i + On))
                ++count;
    }
    g.setColour(ink);
    g.setFont(ctart::face(16.f));
    if (selected >= 0) {
        const char *titles[] = {"頻率", "增益", "寬度 Q", "動態量", "門檻"};
        for (int k = 0; k < 5; ++k)
            if (sliders[k].isVisible())
                text(zh(titles[k]), sliders[k].getX(), height - 89, sliders[k].getWidth(), 24);
        if (more.isVisible() && !more.getToggleState()) {
            int x = sliders[3].getX();
            g.setColour(accent);
            text(zh("動態量與門檻"), x, height - 77, width - 114 - x, 22);
            g.setFont(ctart::face(16.f));
            text(zh("按「動態」展開"), x, height - 53, width - 114 - x, 22);
            g.setFont(ctart::face(16.f));
            g.setColour(ink);
        }
        text(zh("第 ") + String(selected / Stride + 1) + zh(" 段"), 22, height - 90, 91, 24);
    } else {
        g.setFont(ctart::face(22.f));
        text(count == Bands ? zh("已滿八段，右鍵可刪除頻段") : zh("在圖上雙擊新增頻段"), 0, height - 87, width,
             30);
        g.setFont(ctart::face(18.f));
        text(zh("拖曳調整頻率與增益     /     滾輪調整寬度     /     點選頻段可獨聽或開啟動態"), 0, height - 52,
             width, 28);
    }
}
