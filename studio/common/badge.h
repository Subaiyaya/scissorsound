// SPDX-License-Identifier: AGPL-3.0-only
#pragma once
// ScissorSound 八款剪紙主角 © 蘇白，CC BY 4.0，原稿 hero.svg 更名為 badge.svg。
// https://creativecommons.org/licenses/by/4.0/
// EQ 理髮剪、殘響打氣筒、去口水音電蚊拍、去房間回音刮鬍刀。
// 動態四款沿用紙蛇、搖籃、榨汁機與保全手套。
namespace ctart {
// CMake selects the SVG from plugins/<id>/assets. Decode once on the UI thread.
inline std::unique_ptr<juce::Drawable> load(const char* data){
    if(data && *data)
        if(auto xml=juce::parseXML(juce::String::fromUTF8(data)))
            return juce::Drawable::createFromSVG(*xml);
    return {};
}
inline void badge(juce::Graphics& g,const juce::Drawable* asset,juce::String code,
                  juce::Colour ink,juce::Colour paper,juce::Colour bright){
    using namespace juce;
    Graphics::ScopedSaveState state(g);
    g.addTransform(AffineTransform::rotation(-.05f,26,26).translated(15,9));
    Path tag;
    tag.startNewSubPath(1,4);tag.lineTo(51,0);tag.lineTo(54,50);tag.lineTo(4,53);tag.closeSubPath();
    g.setColour(ink);g.fillPath(tag,AffineTransform::translation(2,2));
    g.setColour(paper);g.strokePath(tag,PathStrokeType(4));g.setColour(bright);g.fillPath(tag);
    if(asset)asset->drawWithin(g,{3.f,3.f,47.f,47.f},RectanglePlacement::centred,1.f);
    else {
        g.setColour(ink);g.setFont(22.f);
        g.drawFittedText(code.toUpperCase(),4,4,46,44,Justification::centred,1);
    }
}
}
