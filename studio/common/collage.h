// SPDX-License-Identifier: AGPL-3.0-only
#pragma once
#include "badge.h"
#include <juce_audio_processors/juce_audio_processors.h>

namespace ctart {
using namespace juce;
using Box = Rectangle<int>;
// 語系掛鉤。沒有設定的外掛照原文與原字型顯示。
inline String (*lookup)(const String &) = nullptr;
inline const char *uiFont = "Microsoft JhengHei", *titleFont = "PMingLiU";
// 驗收用：文字縮到下限仍放不下時回報。
inline void (*tooWide)(const String &, float need, int room) = nullptr;
inline String zh(const char *s) {
    auto text = String::fromUTF8(s);
    return lookup ? lookup(text) : text;
}
inline const Colour ink{0xff191815}, card{0xfffffaf0}, paper{0xfff2ede1}, plot{0xff1c2023}, grid{0xff394045},
    axis{0xffc3c9c9}, focus{0xff1555ac}, signal{0xffffd049};
inline Font face(float size, bool bold = true) {
    return Font(FontOptions(uiFont, size * 1.17f, bold ? Font::bold : Font::plain));
}
inline void type(Graphics &g, Box box, const String &text, Colour colour, float size,
                 Justification align = Justification::centred, bool bold = true) {
    g.setColour(colour);
    g.setFont(face(size, bold));
    if (tooWide) {
        const float need = GlyphArrangement::getStringWidth(face(size, bold), text) * .78f;
        if (need > float(box.getWidth()))
            tooWide(text, need, box.getWidth());
    }
    g.drawFittedText(text, box, align, 1, .78f);
    if (bold && size >= 16) {
        Graphics::ScopedSaveState save(g);
        g.addTransform(AffineTransform::translation(.48f, 0.f));
        g.drawFittedText(text, box, align, 1, .78f);
    }
}
inline String db(float level, int decimals = 1) {
    return level <= -119.99f || !std::isfinite(level) ? zh("—") : String(level, decimals);
}
enum class Kind { ess, ride, glue, push, click, room, eq, space, magnet };
struct Spec {
    Kind kind;
    const char *code, *title, *tip, *meter;
    bool right;
};
inline Spec specFor(const String &id) {
    static constexpr Spec specs[] = {
        {Kind::ess, "ess", "壓低刺耳的嘶聲", "先聽削減，再切回處理後", "齒音削減", false},
        {Kind::ride, "ride", "讓每一句都聽得清", "先定目標，再限制調整幅度", "人聲音量", true},
        {Kind::glue, "glue", "收住突然變大的字", "保留一點原音，維持起伏", "壓縮前後", false},
        {Kind::push, "push", "幫副歌留點餘裕", "留意真峰值與衰減量", "真峰值限制", true},
        {Kind::click, "click", "找出嘴裡的小雜點", "切到移除聲，檢查咬字", "嘴聲與噴麥", false},
        {Kind::room, "room", "刮掉多餘的房間聲", "保留自然的句尾與顫音", "房間聲削減", true},
        {Kind::eq, "eq", "修掉多餘的頻率", "左右選頻率，上下調增益", "輸入頻譜", false},
        {Kind::space, "space", "替歌聲換個空間", "先調大小，再聽尾音長短", "空間尾音", true},
        {Kind::magnet, "magnet", "把走音吸回來", "先選調性，再調修音速度", "音準", false}};
    for (auto spec : specs)
        if (id == spec.code)
            return spec;
    return specs[0];
}

// The template is rendered once at 2x. No random numbers, SVG parsing, paths
// for torn edges or grain generation in the meter or slider paint callbacks.
class Print final : public LookAndFeel_V4 {
    std::unique_ptr<Drawable> hero;
    Image frame, cover, fibre;
    int lastW = 0, lastH = 0;
    float density = 2;
    Random rng{440};
    void scrap(Graphics &g, Box b, Colour colour, float angle = 0, float rough = 2.5f) {
        Graphics::ScopedSaveState save(g);
        g.addTransform(AffineTransform::rotation(angle, b.getCentreX(), b.getCentreY()));
        Path p;
        p.startNewSubPath(b.getX(), b.getY());
        for (int x = b.getX() + 4; x < b.getRight(); x += 4)
            p.lineTo(x, b.getY() + rng.nextFloat() * rough);
        p.lineTo(b.getRight(), b.getY());
        for (int y = b.getY() + 6; y < b.getBottom(); y += 6)
            p.lineTo(b.getRight() - rng.nextFloat() * rough, y);
        p.lineTo(b.getRight(), b.getBottom());
        for (int x = b.getRight() - 4; x > b.getX(); x -= 4)
            p.lineTo(x, b.getBottom() - rng.nextFloat() * rough);
        p.lineTo(b.getX(), b.getBottom());
        for (int y = b.getBottom() - 6; y > b.getY(); y -= 6)
            p.lineTo(b.getX() + rng.nextFloat() * rough, y);
        p.closeSubPath();
        g.setColour(ink);
        g.fillPath(p, AffineTransform::translation(2, 3));
        g.setColour(card);
        g.strokePath(p, PathStrokeType(2));
        g.setColour(colour);
        g.fillPath(p);
        if (colour != card) {
            g.setTiledImageFill(fibre, 0, 0, 1.f);
            g.fillPath(p);
        }
    }
    void tape(Graphics &g, int x, int y, float angle, int width) {
        Graphics::ScopedSaveState save(g);
        g.addTransform(AffineTransform::scale(width / 70.f).rotated(angle).translated(float(x), float(y)));
        g.setColour(Colour(0xffe2bf83).withAlpha(.93f));
        g.fillRect(0, 0, 70, 17);
        g.setColour(ink.withAlpha(.13f));
        for (int i = 3; i < 68; i += 4)
            g.drawLine(i, 0, i - 3, 17, .65f);
    }
    void stock(Graphics &g, Box area) {
        g.setColour(paper);
        g.fillRect(area);
        if (fibre.isNull()) {
            fibre = Image(Image::ARGB, 96, 96, false, SoftwareImageType());
            Image::BitmapData bits(fibre, Image::BitmapData::writeOnly);
            Random fibres{735};
            for (int y = 0; y < 96; ++y)
                for (int x = 0; x < 96; ++x)
                    bits.setPixelColour(x, y,
                                        (fibres.nextBool() ? card : ink).withAlpha(fibres.nextFloat() * .068f));
        }
        Image tile(Image::RGB, 100, 100, false, SoftwareImageType());
        {
            Image::BitmapData m(tile, Image::BitmapData::writeOnly);
            for (int y = 0; y < 100; ++y)
                for (int x = 0; x < 100; ++x) {
                    int v = rng.nextInt(14) - 7;
                    m.setPixelColour(x, y, Colour::fromRGB(uint8(242 + v), uint8(237 + v), uint8(225 + v)));
                }
        }
        g.setTiledImageFill(tile, 0, 0, 1.f);
        g.fillRect(area);
    }
    void title(Graphics &g, int width) {
        auto first = name.upToFirstOccurrenceOf(" ", false, false).toUpperCase();
        auto last = name.fromFirstOccurrenceOf(" ", false, false).toUpperCase();
        int split = width * first.length() / jmax(1, first.length() + last.length());
        Box a(18, 14, split, 44), b(18 + split, 13, width - split, 45);
        scrap(g, a, card, -.035f);
        scrap(g, b, accent, .014f);
        g.setFont(Font(FontOptions("Arial Black", width > 310 ? 41.f : 35.f, Font::plain)));
        g.setColour(ink);
        g.drawFittedText(first, a.reduced(5, 1), Justification::centred, 1, .72f);
        g.setColour(card);
        g.drawFittedText(last, b.reduced(5, 1), Justification::centred, 1, .72f);
    }
    void dots(Graphics &g, Box b) {
        g.setColour(ink.withAlpha(.42f));
        for (int y = b.getY(); y < b.getBottom(); y += 6)
            for (int x = b.getX() + y % 4; x < b.getRight(); x += 6)
                g.fillEllipse(float(x), float(y), 2.2f, 2.2f);
    }
    void image(Graphics &g, Box b, float angle) {
        Graphics::ScopedSaveState save(g);
        g.addTransform(AffineTransform::rotation(angle, b.getCentreX(), b.getCentreY()));
        if (hero)
            // Keep the artist's original 360 x 360 viewBox, including transparent margins.
            hero->draw(
                g, 1,
                AffineTransform::scale(b.getWidth() / 360.f).translated(float(b.getX()), float(b.getY())));
        else
            type(g, b, name, ink, 18);
    }
    void score(Graphics &g, int x, int y, float angle) {
        Graphics::ScopedSaveState save(g);
        g.addTransform(AffineTransform::rotation(angle).translated(float(x), float(y)));
        scrap(g, {0, 0, 452, 119}, card, 0, 5);
        g.setColour(ink);
        for (int row : {13, 74}) {
            for (int i = 0; i < 5; ++i)
                g.fillRect(0, row + i * 7, 452, 1);
            for (int i = 12; i < 445; i += 23) {
                int ny = row + 9 + rng.nextInt(7) * 4;
                g.fillEllipse(float(i), float(ny - 4), 10.f, 8.f);
                g.fillRect(i + 9, ny - 22, 2, 22);
            }
        }
    }
    void motif(Graphics &g) {
        Graphics::ScopedSaveState save(g);
        if (spec.kind == Kind::eq) {
            for (int i = 0; i < 5; ++i)
                scrap(g, {40 + 38 * i, 110, 30, 300}, i % 2 ? accent : Colour(0xffc32b20), -.3665f);
        } else if (spec.kind == Kind::push) {
            for (int i = 0; i < 2; ++i) {
                Graphics::ScopedSaveState row(g);
                g.addTransform(
                    AffineTransform::rotation(i ? .105f : -.122f).translated(382.f, 138.f + i * 248));
                g.setColour(ink);
                g.fillRect(0, 0, 394, 26);
                g.setColour(bright);
                for (int j = 0; j < 10; ++j) {
                    Path p;
                    float x = 18.f + j * 40;
                    p.startNewSubPath(x, 2);
                    p.lineTo(x + 19, 2);
                    p.lineTo(x + 5, 24);
                    p.lineTo(x - 14, 24);
                    p.closeSubPath();
                    g.fillPath(p);
                }
            }
        } else if (spec.kind == Kind::glue || spec.kind == Kind::room) {
            auto circle = [&](int x, int y, int r) {
                bool foam = spec.kind == Kind::room;
                g.setColour(foam ? card : accent);
                g.fillEllipse(float(x - r), float(y - r), float(2 * r), float(2 * r));
                g.setColour(foam ? accent : card);
                g.drawEllipse(float(x - r), float(y - r), float(2 * r), float(2 * r), 4.f);
                g.setColour(bright);
                if (foam)
                    g.fillEllipse(x - 7 - .65f * r, y - 5 - .65f * r, 1.3f * r, 1.3f * r);
                else
                    for (int i = 0; i < 8; ++i)
                        g.drawLine(float(x), float(y), x + .9f * r * std::cos(i * .7854f),
                                   y + .9f * r * std::sin(i * .7854f), 4.f);
            };
            if (spec.kind == Kind::glue) {
                circle(204, 122, 48);
                circle(297, 374, 39);
                circle(66, 330, 49);
            } else {
                circle(615, 316, 74);
                circle(669, 256, 49);
                circle(420, 365, 62);
                circle(452, 315, 32);
                circle(680, 159, 35);
                circle(700, 107, 14);
                circle(485, 275, 72);
                circle(571, 367, 42);
                circle(443, 141, 16);
            }
        } else if (spec.kind == Kind::magnet) {
            for (int i = 0; i < 9; ++i)
                scrap(g, {38 + 25 * i, 358 + i % 3 * 15, 17, 32}, i % 2 ? signal : bright, .1f * (i - 4));
        } else if (spec.kind == Kind::space) {
            g.setColour(bright);
            for (int i = 0; i < 3; ++i) {
                Path p;
                p.startNewSubPath(408 + i * 25, 413);
                p.lineTo(408 + i * 25, 216);
                p.quadraticTo(407 + i * 25, 154 + i * 15, 552, 82 + i * 25);
                p.quadraticTo(694 - i * 25, 144 + i * 20, 695 - i * 25, 216);
                p.lineTo(695 - i * 25, 413);
                g.strokePath(p, PathStrokeType(9));
            }
        } else if (spec.kind == Kind::ride) {
            for (int j = 0; j < 6; ++j) {
                int h = 100 + roundToInt(70 * std::cos(j * 1.8));
                Box b(455 + j * 49, 236 - h / 2, 28, h);
                g.setColour(accent);
                g.fillRect(b);
                g.setColour(card);
                g.drawRect(b, 3);
            }
            for (int x = 390; x < 720; x += 11)
                g.fillRect(x, 233, 6, 5);
        } else if (spec.kind == Kind::click) {
            Path p;
            p.startNewSubPath(0, 161);
            for (auto pt : std::array<Point<int>, 12>{{{138, 211},
                                                       {129, 117},
                                                       {201, 147},
                                                       {328, 74},
                                                       {262, 183},
                                                       {343, 284},
                                                       {215, 264},
                                                       {226, 457},
                                                       {125, 323},
                                                       {55, 400},
                                                       {90, 284},
                                                       {0, 269}}})
                p.lineTo(pt.toFloat());
            p.closeSubPath();
            g.setColour(ink);
            g.fillPath(p);
            g.setColour(card);
            g.strokePath(p, PathStrokeType(5));
        } else {
            g.setColour(accent);
            for (int x : {235, 246, 257}) {
                Path p;
                p.startNewSubPath(x, 123);
                p.quadraticTo(x + 12, 97, x + 32, 104);
                p.quadraticTo(x + 52, 111, x + 61, 92);
                g.strokePath(p, PathStrokeType(4));
            }
        }
    }
    void poster(Graphics &g, int dx, int dy) {
        struct Layout {
            int angle, press, tilt, dx, y, size;
        };
        // Indexed by Kind. All dimensions are in 720 x 460 logical pixels.
        constexpr Layout layouts[] = {{-8, -9, -3, 0, 90, 339},  {4, 8, 4, 4, 108, 310},
                                      {-6, 12, -5, -6, 97, 337}, {-9, -11, 3, 0, 94, 320},
                                      {-15, 15, 5, -9, 87, 347}, {-7, -8, -3, 7, 104, 315},
                                      {8, -6, 2, -3, 103, 332},  {3, 10, -4, 8, 106, 318},
                                      {-8, 5, -3, 0, 91, 332}};
        auto &m = layouts[int(spec.kind)];
        const int x = spec.right ? 38 : 310, a = spec.right ? 386 : 14;
        bool dark = spec.kind == Kind::eq || spec.kind == Kind::space;
        bool torn = spec.kind == Kind::ride || spec.kind == Kind::click;
        bool deep = spec.kind == Kind::ride || spec.kind == Kind::room || spec.kind == Kind::eq;
        stock(g, {-dx, -dy, 720 + 2 * dx, 460 + 2 * dy});
        scrap(g, {-30 - dx, 85, 795 + 2 * dx, 397 + dy}, deep ? accent : bright,
              degreesToRadians(float(m.tilt)), 7);
        dots(g, {-dx, 83, 720 + 2 * dx, 380 + dy});
        {
            Graphics::ScopedSaveState save(g);
            int y = spec.right ? 125 : 243;
            g.addTransform(AffineTransform::rotation(degreesToRadians(float(m.press)), a + 173, y + 106));
            scrap(g, {a - 40, y, 427, 212}, Colour(0xffe3d6bc), 0, 8);
            for (int k : {0, 150}) {
                type(g, {a - 28, y + 6 + k, 400, 38}, "THE  SOUND  POST", ink, 38);
                g.setColour(ink);
                g.fillRect(a - 29, y + 45 + k, 402, 2);
                type(g, {a - 29, y + 47 + k, 400, 13},
                     "VOL. 07     /     SCISSORSOUND       MUSIC     &     VOICE", ink, 11);
            }
            g.setColour(ink.withAlpha(.72f));
            for (int r = 65; r < 149; r += 6)
                for (int c = 0; c < 5; ++c)
                    g.fillRect(a - 30 + c * 81, y + r, 56 + rng.nextInt(21), 3);
        }
        scrap(g, {a + 28, 124, 280, 245}, deep ? bright : accent, degreesToRadians(-1.8f * m.press), 7);
        score(g, a - 75, spec.right ? 316 : 110, degreesToRadians(-.75f * m.press));
        motif(g);
        if (torn) {
            scrap(g, {x + 23, 150, 323, 235}, accent, spec.right ? .105f : -.105f, 6);
            scrap(g, {x - 9, 195, 391, 70}, card, -.038f, 4);
            scrap(g, {x + 17, 263, 334, 43}, card, .017f, 3);
            tape(g, x + 26, 186, -.14f, 81);
        } else if (dark) {
            scrap(g, {x - 10, 130, 393, 270}, ink, spec.right ? .07f : -.087f, 4);
            scrap(g, {x, 131, 372, 263}, accent, -.019f, 5);
            tape(g, x + 247, 108, .314f, 110);
        } else {
            scrap(g, {x - 14, 137, 390, 254}, ink, spec.kind == Kind::glue ? .052f : -.07f, 5);
            scrap(g, {x, 125, 366, 275}, card, spec.right ? .024f : -.024f, 5);
            tape(g, x + 111, 113, -.087f, 115);
        }
        image(g, {a + m.dx, m.y, m.size, m.size}, degreesToRadians(float(m.angle)));
        Box tag(x + 92, torn ? 150 : 163, 181, 29);
        scrap(g, tag, dark ? bright : torn ? ink : accent, torn ? -.052f : dark ? -.028f : .028f);
        type(g, tag, zh(action.toRawUTF8()), dark ? ink : card, 18);
        g.setColour(dark ? card : ink);
        g.setFont(Font(FontOptions(titleFont, 37.f, Font::bold)));
        for (int i = 0; i < 2; ++i)
            g.drawFittedText(zh(spec.title), x + 22 + i, torn ? 201 : 206, 320, 53, Justification::centred, 1,
                             .78f);
        type(g, {x + 17, torn ? 267 : 258, 332, 30}, name, dark ? card : ink, 21);
        const auto credit = dark ? card : torn ? bright : accent;
        type(g, {x + 18, torn ? 313 : 302, 330, 27}, zh("介面插畫   /   蘇白    ·    CC BY 4.0"), credit, 16);
        type(g, {x + 18, torn ? 342 : 335, 330, 28}, zh("點任意處關閉"), credit, 16);
        scrap(g, {495, 8, 218, 55}, card, .018f);
        title(g, 350);
        type(g, {503, 13, 197, 25}, zh("ScissorSound    /    蘇白"), ink, 20, Justification::centredRight);
        type(g, {503, 37, 197, 21}, zh(action.toRawUTF8()), ink, 16, Justification::centredRight);
        Box hint(spec.right ? 19 : 475, 411, 226, 27);
        scrap(g, hint, card, -.017f);
        type(g, hint, zh(spec.tip), ink, 16);
    }
    void compose(Graphics &g, int w, int h) {
        stock(g, {0, 0, w, h});
        title(g, 304);
        if (spec.kind == Kind::magnet) {
            scrap(g, {345, 11, 395, 44}, accent, .012f);
            image(g, {343, 0, 68, 68}, -.08f);
            type(g, {416, 10, 116, 46}, zh(action.toRawUTF8()), card, 20);
            type(g, {536, 14, 104, 21}, "ScissorSound", card, 14);
            type(g, {536, 33, 104, 19}, zh("蘇白"), card, 13);
            scrap(g, {17, 72, 726, 224}, plot, -.002f);
            for (Box b : {Box(18,391,127,94), Box(153,391,224,94), Box(385,391,357,94)}) {
                scrap(g,b,card,-.006f);
                scrap(g,{b.getX(),389,b.getWidth(),6},accent,.003f);
            }
            tape(g, 5, 75, -.29f, 57);
            tape(g, 710, 290, -.16f, 38);
            return;
        }
        const bool eq = spec.kind == Kind::eq;
        const int end = eq ? w - 238 : (spec.kind == Kind::click || spec.kind == Kind::room ? w - 20 : w - 125);
        scrap(g, {340, 10, end - 340, 47}, Colour(0xffdfd1b7), -.035f, 5);
        dots(g, {342, 13, end - 346, 44});
        scrap(g, {373, 8, end - 373, 50}, accent, .022f);
        image(g, {344, 0, 68, 68}, -.122f);
        type(g, {411, 12, end - 520, 42}, action, card, eq && w >= 880 ? 20 : 17, Justification::centredLeft);
        type(g, {end - 97, 11, 85, 22}, "ScissorSound", card, 15, Justification::centredRight);
        type(g, {end - 102, 33, 90, 19}, zh("蘇白"), card, 14, Justification::centredRight);
        int top = eq ? h - 99 : 289;
        scrap(g, {eq ? 12 : 17, top, w - (eq ? 24 : 34), eq ? 91 : 94}, card, -.004f, 3);
        scrap(g, {24, top - 5, w - 48, 11}, accent, .002f, 2);
        tape(g, 13, top + 2, -.28f, 60);
        if (!eq) {
            type(g, {245, 400, 266, 40}, zh(spec.tip), Colour(0xff5e584d), 16, Justification::centredLeft);
            g.setColour(plot);
            g.fillRect(18, 71, 684, 204);
            g.setColour(grid);
            for (int i = 0; i <= 16; ++i)
                g.fillRect(39 + 40 * i, 114, 1, 131);
            for (int y = 116; y <= 244; y += 32)
                g.fillRect(39, y, 642, 1);
        }
    }

  public:
    const Spec spec;
    const String name, action;
    const Colour accent, bright;
    unsigned builds = 0;
    Print(String id, String titleText, const var &palette, const char *svg)
        : hero(load(svg)), spec(specFor(id)), name(titleText), action(palette["action"].toString()),
          accent(id == "room" ? Colour(0xff15566a)
                              : Colour::fromString("ff" + palette["accent"].toString().substring(1))),
          bright(id == "room" ? Colour(0xffa9e4d7)
                              : Colour::fromString("ff" + palette["track"].toString().substring(1))) {
        setColour(PopupMenu::backgroundColourId,card);setColour(PopupMenu::textColourId,ink);
        setColour(PopupMenu::highlightedBackgroundColourId,bright);setColour(PopupMenu::highlightedTextColourId,ink);
        setColour(ComboBox::textColourId, ink);
        setColour(Slider::textBoxTextColourId, ink);
        setColour(Slider::textBoxOutlineColourId, Colours::transparentBlack);
    }
    void drawPopupMenuBackground(Graphics& g,int w,int h)override{
        g.fillAll(card);g.setColour(ink);g.drawRect(0,0,w,h,2);
    }
    void drawTooltip(Graphics& g,const String& s,int w,int h)override{
        drawPopupMenuBackground(g,w,h);type(g,{4,2,w-8,h-4},s,ink,14);
    }
    // Show only when the input meter is at its silence floor. Remain
    // click-through: this is drawn in the plot, never a child component.
    static bool quiet(float level) { return !std::isfinite(level) || level <= -119.99f; }
    void guide(Graphics &g, Box area, float level) const {
        if (!quiet(level))
            return;
        constexpr const char *hints[] = {"先播放一段有齒音的人聲。",     "先播放音量落差最大的段落。",
                                         "先聽副歌最用力的那一句。",     "先播放整首歌最大聲的地方。",
                                         "先播放一句近距離收音的人聲。", "播放一句尾音拖得特別長的歌詞。",
                                         "找一句最能聽出問題的歌詞。",   "挑一段句尾有留白的人聲。",
                                         "先唱一句，看看磁鐵吸到哪個音"};
        g.setColour(plot.withAlpha(.85f));
        g.fillRoundedRectangle(area.toFloat(), 4);
        type(g, area, zh(hints[int(spec.kind)]), axis, 17, Justification::centred, false);
    }
    // 放大顯示時用實際倍率重印底圖，文字和紙邊才不會糊。
    void setDensity(float x) {
        if (density != x) {
            density = x;
            lastW = 0;
        }
    }
    float getDensity() const { return density; }
    void sticker(Graphics &g, Box b, float angle) { image(g, b, angle); }
    // 視窗比例和畫面不同時（例如全螢幕），用同一套剪紙把兩側或上下填滿。
    void margins(Graphics &g, int w, int h, Box hole, float s) {
        rng.setSeed(911);
        stock(g, {0, 0, w, h});
        const bool wide = hole.getX() >= hole.getY();
        const int room = wide ? hole.getX() : hole.getY();
        if (room > 12)
            for (int k : {0, 1}) {
                Graphics::ScopedSaveState save(g);
                const int len = wide ? h : w;
                Box side = wide ? Box(k ? w - room : 0, 0, room, h) : Box(0, k ? h - room : 0, w, room);
                g.reduceClipRegion(side.expanded(12));
                auto put = [&](float from, float size, Colour c, float angle) {
                    int a = roundToInt(from * len), n = roundToInt(size * len);
                    scrap(g, wide ? Box(side.getX() - 40, a, room + 80, n) : Box(a, side.getY() - 40, n, room + 80), c,
                          k ? -angle : angle, 7);
                };
                put(.06f, .36f, accent, .05f);
                put(.55f, .37f, bright, -.06f);
                dots(g, wide ? Box(side.getX(), int(.44f * h), room, int(.16f * h)) : Box(int(.44f * w), side.getY(), int(.16f * w), room));
                {
                    Graphics::ScopedSaveState sheet(g);
                    g.addTransform(AffineTransform::translation(-226.f, -60.f)
                                       .scaled(s * .8f)
                                       .rotated(k ? .35f : -.35f)
                                       .translated(side.toFloat().getCentre()));
                    score(g, 0, 0, 0);
                }
                const int size = roundToInt(jmin(room * .86f, 210 * s));
                image(g, Box(size, size).withCentre(wide ? Point<int>(side.getCentreX(), int((k ? .72f : .25f) * h))
                                                         : Point<int>(int((k ? .75f : .25f) * w), side.getCentreY())),
                      k ? .22f : -.2f);
            }
        scrap(g, hole.expanded(jmin(room / 2, roundToInt(9 * s))), card, 0, 5);
    }
    // 有語系表的外掛，選單也用該語言的字型。
    Font getPopupMenuFont() override { return lookup ? face(15, false) : LookAndFeel_V4::getPopupMenuFont(); }
    void background(Graphics &g, int w, int h) {
        if (lastW != w || lastH != h) {
            lastW = w;
            lastH = h;
            ++builds;
            rng.setSeed(440);
            frame = Image(Image::RGB, roundToInt(w * density), roundToInt(h * density), false, SoftwareImageType());
            Graphics layer(frame);
            layer.addTransform(AffineTransform::scale(density));
            compose(layer, w, h);
        }
        g.drawImage(frame, Rectangle<float>(0, 0, float(w), float(h)));
    }
    void front(Graphics &g, Box bounds) {
        // Extend paper, ink and halftones into the bleed of the resizable EQ.
        // Preserve the aspect ratio of the illustration and text.
        const int w = bounds.getWidth(), h = bounds.getHeight();
        if (w <= 0 || h <= 0)
            return;
        if (cover.getWidth() != 2 * w || cover.getHeight() != 2 * h) {
            cover = Image(Image::RGB, 2 * w, 2 * h, false, SoftwareImageType());
            Graphics layer(cover);
            const float scale = jmin(w / 720.f, h / 460.f);
            const float dx = (w - 720 * scale) * .5f, dy = (h - 460 * scale) * .5f;
            layer.addTransform(AffineTransform::scale(2 * scale).translated(2 * dx, 2 * dy));
            rng.setSeed(731);
            poster(layer, roundToInt(std::ceil(dx / scale)), roundToInt(std::ceil(dy / scale)));
        }
        g.drawImage(cover, bounds.toFloat(), RectanglePlacement::stretchToFit);
    }
    void drawButtonBackground(Graphics &g, Button &b, const Colour &, bool hover, bool pressed) override {
        if (b.getComponentID() == "listen") {
            const bool on = b.getToggleState();
            auto rail = b.getLocalBounds().reduced(1, 6).toFloat();
            g.setColour(on || spec.kind == Kind::click ? bright : paper);
            g.fillRoundedRectangle(rail, 10);
            g.setColour(b.hasKeyboardFocus(true) ? focus : ink);
            g.drawRoundedRectangle(rail, 10, 2);
            g.fillEllipse(on ? rail.getRight() - 19 : rail.getX() + 3, rail.getCentreY() - 8, 16, 16);
            return;
        }
        Box area = b.getLocalBounds().reduced(2).withTrimmedRight(2).withTrimmedBottom(2);
        g.setColour(ink);
        g.fillRect(area.translated(2, 3));
        if (pressed)
            area.translate(1, 2);
        g.setColour(b.getToggleState() ? ink : (hover ? bright : card));
        g.fillRect(area);
        g.setColour(ink);
        g.drawRect(area, 2);
        if (b.hasKeyboardFocus(true)) {
            g.setColour(focus);
            g.drawRect(b.getLocalBounds(), 2);
        }
    }
    void drawButtonText(Graphics &g, TextButton &b, bool, bool down) override {
        if (b.getComponentID() == "listen")
            return;
        type(g, b.getLocalBounds().reduced(5, 2).translated(down ? 0 : -1, down ? 1 : -1), b.getButtonText(),
             b.getToggleState() ? card : ink, 17);
    }
    void drawComboBox(Graphics &g, int w, int h, bool, int, int, int, int, ComboBox &b) override {
        g.setColour(ink);
        g.fillRect(3, 3, w - 3, h - 3);
        g.setColour(bright);
        g.fillRect(0, 0, w - 3, h - 3);
        g.setColour(b.hasKeyboardFocus(true) ? focus : ink);
        g.drawRect(0, 0, w - 3, h - 3, 2);
        Path arrow;
        arrow.addTriangle(w - 24.f, h * .42f, w - 12.f, h * .42f, w - 18.f, h * .59f);
        g.fillPath(arrow);
    }
    void positionComboBoxText(ComboBox &b, Label &l) override {
        l.setBounds(4, 0, b.getWidth() - 31, b.getHeight() - 3);
        l.setFont(face(16));
        l.setColour(Label::textColourId, ink);
        l.setJustificationType(Justification::centred);
    }
    void drawLinearSlider(Graphics &g, int x, int y, int w, int h, float pos, float, float, Slider::SliderStyle,
                          Slider &s) override {
        const float cy = y + h * .5f;
        g.setColour(ink);
        if (s.getComponentID() == "monitor") {
            auto rail = Rectangle<float>(1, cy - 11, 62, 22);
            g.setColour(bright);
            g.fillRoundedRectangle(rail, 11);
            g.setColour(s.hasKeyboardFocus(true) ? focus : ink);
            g.drawRoundedRectangle(rail, 11, 2);
            g.fillEllipse(pos - 8, cy - 8, 16, 16);
            return;
        }
        g.fillRect(float(x - 7), cy - 3.5f, float(w + 14), 7.f);
        g.setColour(paper);
        g.fillRect(pos, cy - 2.5f, jmax(0.f, x + w + 6 - pos), 5.f);
        g.setColour(ink);
        float grow=s.isMouseOverOrDragging(true)?2.f:0.f;
        g.fillRect(pos-8-grow,cy-13-grow,16+2*grow,26+2*grow);
        g.setColour(grow?accent.brighter():accent);
        g.fillRect(pos-6-grow,cy-11-grow,12+2*grow,22+2*grow);
        if (s.hasKeyboardFocus(true)) {
            g.setColour(focus);
            g.drawRect(x, y, w, h, 1);
        }
    }
    Slider::SliderLayout getSliderLayout(Slider &s) override {
        if (spec.kind == Kind::eq)
            return LookAndFeel_V4::getSliderLayout(s);
        Slider::SliderLayout l;
        int w = s.getWidth();
        bool compact = w < 170;
        l.textBoxBounds = compact ? Box(0, 22, w, 24) : Box(w / 2 - 6, 0, w - w / 2 + 6, 27);
        l.sliderBounds = Box(8, compact ? 42 : 25, jmax(0, w - 16), 32);
        if (s.getComponentID() == "monitor")
            l.sliderBounds = Box(12, 42, 40, 32);
        return l;
    }
    Label *createSliderTextBox(Slider &s) override {
        auto *l = LookAndFeel_V4::createSliderTextBox(s);
        if (spec.kind == Kind::eq) {
            l->setFont(face(16));
        } else {
            l->setFont(face(20));
            l->setBorderSize(BorderSize<int>(0));
            l->setJustificationType(s.getWidth() < 170 ? Justification::centredLeft
                                                       : Justification::centredRight);
        }
        return l;
    }
};

// A single focusable disclosure: open via the illustration, close by click or Escape.
struct Cover final : Button {
    Print &paperLook;
    explicit Cover(Print &view) : Button(zh("關於")), paperLook(view) {
        setTooltip(zh("點圖示查看關於"));
        setMouseCursor(MouseCursor::PointingHandCursor);
        onClick = [this] { showPoster(!getToggleState()); };
    }
    void showPoster(bool on) {
        setToggleState(on, dontSendNotification);
        setButtonText(zh(on ? "關閉關於" : "關於"));
        setTooltip(zh(on ? "點任意處關閉" : "點圖示查看關於"));
        place();
        toFront(false);
        repaint();
    }
    void place() { setBounds(getToggleState() ? getParentComponent()->getLocalBounds() : Box(343, 0, 68, 68)); }
    void paintButton(Graphics &g, bool hover, bool) override {
        if (getToggleState())
            paperLook.front(g, getLocalBounds());
        if (!getToggleState() && (hover || hasKeyboardFocus(true))) {
            g.setColour(focus);
            g.drawRect(getLocalBounds(), 2);
        }
    }
    bool keyPressed(const KeyPress &k) override {
        if (getToggleState() && k == KeyPress::escapeKey) {
            showPoster(false);
            return true;
        }
        return Button::keyPressed(k);
    }
};
} // namespace ctart