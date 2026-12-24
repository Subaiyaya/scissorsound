// SPDX-License-Identifier: AGPL-3.0-only
#pragma once
#include "collage.h"
#include <stdexcept>

namespace ctart {
inline void snapshot(Component &e, String name) {
    auto &look = dynamic_cast<Print &>(e.getLookAndFeel());
    const auto before = look.builds;
    for (auto *c : e.getChildren()) {
        if (!c->isVisible())
            continue;
        if (!e.getLocalBounds().contains(c->getBounds()))
            throw std::runtime_error("outside editor");
        if (auto *s = dynamic_cast<Slider *>(c)) {
            auto layout = look.getSliderLayout(*s);
            if (!s->getLocalBounds().contains(layout.textBoxBounds))
                throw std::runtime_error("text bounds");
            for (auto *child : s->getChildren())
                if (auto *l = dynamic_cast<Label *>(child)) {
                    for (double v : {s->getMinimum(), s->getValue(), s->getMaximum()}) {
                        auto t = s->getTextFromValue(v);
                        auto width = GlyphArrangement::getStringWidth(l->getFont(), t);
                        if (width * .8f > l->getWidth())
                            throw std::runtime_error("numeric text overflow: " + t.toStdString());
                    }
                }
        }
    }
    for(auto* child:e.getChildren())if(child->isVisible()){
        if(auto* client=dynamic_cast<TooltipClient*>(child))
            if(client->getTooltip().isEmpty())throw std::runtime_error("empty tooltip "+child->getName().toStdString());
    }
    for (float scale : {1.f, 1.5f, 2.f}) {
        auto image = e.createComponentSnapshot(e.getLocalBounds(), true, scale);
        if (image.getWidth() != roundToInt(scale * e.getWidth()) ||
            image.getHeight() != roundToInt(scale * e.getHeight()))
            throw std::runtime_error("snapshot dimensions");
        auto suffix = scale == 1.f ? String() : String("-") + String(roundToInt(scale * 100));
        FileOutputStream out(File::getCurrentWorkingDirectory().getChildFile(name + suffix + ".png"));
        out.setPosition(0);
        out.truncate();
        if (!PNGImageFormat().writeImageToStream(image, out))
            throw std::runtime_error("snapshot");
    }
    auto luminance=[](Colour colour){
        auto linear=[](double x){return x<.04045?x/12.92:std::pow((x+.055)/1.055,2.4);};
        return .2126*linear(colour.getFloatRed())+.7152*linear(colour.getFloatGreen())+.0722*linear(colour.getFloatBlue());
    };
    if(name.endsWith("-basic")){
        for(float scale:{1.f,1.5f,2.f}){
            Image swatch(Image::RGB,int(320*scale),int(104*scale),true,SoftwareImageType());{Graphics g(swatch);
            g.addTransform(AffineTransform::scale(scale));
            look.drawPopupMenuBackground(g,320,104);
            type(g,{6,4,308,40},zh("選擇預設組合"),ink,16);
            g.reduceClipRegion(0,50,320,54);g.setOrigin(0,50);look.drawTooltip(g,zh("調整參數，Shift 細調，雙擊還原"),320,54);}
            if(swatch.getPixelAt(int(6*scale),int(6*scale))!=card||swatch.getPixelAt(int(6*scale),int(56*scale))!=card||
                (luminance(card)+.05)/(luminance(ink)+.05)<4.5)throw std::runtime_error("paper contrast "+swatch.getPixelAt(int(6*scale),int(6*scale)).toString().toStdString()+" "+swatch.getPixelAt(int(6*scale),int(56*scale)).toString().toStdString());
            FileOutputStream out(File::getCurrentWorkingDirectory().getChildFile(name+"-tips-"+String(int(scale*100))+".png"));
            out.setPosition(0);out.truncate();PNGImageFormat().writeImageToStream(swatch,out);
        }
    }
    if (look.builds > before + 1)
        throw std::runtime_error("frame rebuilt on repaint");
}
inline void checkAbout(Component &e, AudioProcessor &p, String id) {
    // Hit-test the component tree without creating a native window.
    if (e.isOnDesktop()) throw std::runtime_error("expected offscreen editor");
    e.setVisible(true);
    MemoryBlock before, after;
    p.getStateInformation(before);
    for (auto *c : e.getChildren())
        if (auto *cover = dynamic_cast<Cover *>(c)) {
            if (cover->getToggleState() || cover->getBounds() != Box(343, 0, 68, 68) ||
                e.getComponentAt(50, 28) == cover || e.getComponentAt(375, 30) != cover)
                throw std::runtime_error("open directly with icon-only about");
            cover->onClick();
            if (!cover->getToggleState() || cover->getBounds() != e.getLocalBounds())
                throw std::runtime_error("cover");
            snapshot(e, id + "-about");
            if (e.getComponentAt(33, 300) != cover)
                throw std::runtime_error("about hit");
            cover->onClick();
            if (cover->getToggleState())
                throw std::runtime_error("about dismiss");
            cover->onClick();
            if (!cover->keyPressed(KeyPress(KeyPress::escapeKey)) || cover->getToggleState())
                throw std::runtime_error("escape");
            p.getStateInformation(after);
            if (before != after)
                throw std::runtime_error("about changed processor state");
            return;
        }
    throw std::runtime_error("missing cover");
}
inline void checkAbout(AudioProcessorEditor &e, String id) { checkAbout(e, *e.getAudioProcessor(), id); }
inline void checkReopen(AudioProcessor &p, std::unique_ptr<AudioProcessorEditor> &editor) {
    for (auto *c : editor->getChildren())
        if (auto *about = dynamic_cast<Cover *>(c))
            about->showPoster(true);
    editor.reset();
    editor.reset(p.createEditor());
    for (auto *c : editor->getChildren())
        if (auto *about = dynamic_cast<Cover *>(c)) {
            if (about->getToggleState() || about->getBounds() == editor->getLocalBounds())
                throw std::runtime_error("reopened in about");
            return;
        }
    throw std::runtime_error("missing about after reopen");
}
} // namespace ctart
