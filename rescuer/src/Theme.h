// SPDX-License-Identifier: AGPL-3.0-only
#pragma once
#include <BinaryData.h>
#include <map>

struct Paper final:LookAndFeel_V4 {
    static String tr8(const char* s){return String::fromUTF8(s);}
    var data=JSON::parse(String::fromUTF8(BinaryData::theme_json,BinaryData::theme_jsonSize));
    std::map<String,Colour> palette;
    struct Type {
        Typeface::Ptr medium=Typeface::createSystemTypefaceFor(BinaryData::medium_ttf,BinaryData::medium_ttfSize);
        Typeface::Ptr bold=Typeface::createSystemTypefaceFor(BinaryData::bold_ttf,BinaryData::bold_ttfSize);
        Typeface::Ptr heavy=Typeface::createSystemTypefaceFor(BinaryData::heavy_ttf,BinaryData::heavy_ttfSize);
        Typeface::Ptr song=Typeface::createSystemTypefaceFor(BinaryData::song_ttf,BinaryData::song_ttfSize);
    };
    SharedResourcePointer<Type> type;
    Image fibres=ImageCache::getFromMemory(BinaryData::fibres_png,BinaryData::fibres_pngSize);
    Image grain=ImageCache::getFromMemory(BinaryData::grain_png,BinaryData::grain_pngSize);
    std::unique_ptr<Drawable> scissors=Drawable::createFromImageData(BinaryData::scissors_svg,BinaryData::scissors_svgSize);
    Colour col(const char* k)const{
        auto it=palette.find(k);
        return it!=palette.end()?it->second:Colours::black;
    }
    Font font(float size,int weight=700)const{
        auto face=weight==0?type->song:weight==900?type->heavy:weight==500?type->medium:type->bold;
        return Font(FontOptions(face).withPointHeight(size));
    }
    Paper(){
        if(int(data["schema"])==1)
            if(auto* colours=data.getProperty("colors",{}).getDynamicObject())
                for(auto& kv:colours->getProperties())
                    palette.emplace(kv.name.toString(),Colour::fromString("ff"+kv.value.toString().substring(1)));
        setColour(TextButton::buttonColourId,col("card"));
        setColour(TextButton::buttonOnColourId,col("ink"));
        setColour(TextButton::textColourOffId,col("ink"));
        setColour(TextButton::textColourOnId,col("card"));
        setColour(ComboBox::textColourId,col("ink"));
        setColour(PopupMenu::backgroundColourId,col("card"));setColour(PopupMenu::textColourId,col("ink"));
        setColour(PopupMenu::highlightedBackgroundColourId,col("red"));
        setColour(PopupMenu::highlightedTextColourId,col("card"));
    }
    void text(Graphics& g,const String& s,Rectangle<int> r,float size,const char* ink="ink",
              int weight=700,int align=Justification::centred,float stretch=1)const{
        if(r.isEmpty()||!g.clipRegionIntersects(r))return;
        g.setFont(font(size,weight).withHorizontalScale(stretch));g.setColour(col(ink));
        g.drawFittedText(s,r,align,1,.55f);
    }
    Font getComboBoxFont(ComboBox&)override{return font(14);}
    void drawPopupMenuBackground(Graphics& g,int w,int h)override{
        g.fillAll(col("ink"));g.setColour(col("card"));g.fillRect(2,2,w-6,h-6);
    }
    void drawTooltip(Graphics& g,const String& s,int w,int h)override{
        drawPopupMenuBackground(g,w,h);text(g,s,{4,2,w-8,h-5},14);
    }
    Font getPopupMenuFont()override{return font(16);}
    void positionComboBoxText(ComboBox& box,Label& label)override{
        label.setBounds(6,0,box.getWidth()-22,box.getHeight()-2);
        label.setFont(font(14));
    }
    void drawComboBox(Graphics& g,int w,int h,bool down,int,int,int,int,ComboBox& box)override{
        g.setColour(col("ink"));g.fillRect(2,2,w-2,h-2);
        g.setColour(col(down?"hover":"card"));g.fillRect(0,0,w-2,h-2);
        g.setColour(col(box.hasKeyboardFocus(true)?"focus":"ink"));g.drawRect(0,0,w-2,h-2,2);
        float x=float(w-14),y=float(h/2);
        g.drawLine(x-4,y-3,x,y+1,2);g.drawLine(x,y+1,x+4,y-3,2);
    }
    int getSliderThumbRadius(Slider&)override{return 9;}
    void drawLinearSlider(Graphics& g,int x,int y,int w,int h,float pos,float,float,Slider::SliderStyle,Slider& s)override{
        auto track=Rectangle<int>(x-8,y+h/2-4,w+16,8);
        g.setColour(col("disabled"));g.fillRect(track);
        g.setColour(col("ink"));g.drawRect(track);g.fillRect(track.withRight(roundToInt(pos)));
        auto grip=Rectangle<float>(pos-8.5f,track.getCentreY()-13.f,17.f,26.f);
        g.setColour(col(s.isEnabled()?"red":"muted"));g.fillRoundedRectangle(grip,2);
        g.setColour(col(s.hasKeyboardFocus(true)?"focus":"ink"));g.drawRoundedRectangle(grip,2,2);
    }
    void drawButtonBackground(Graphics&,Button&,const Colour&,bool,bool)override{}
    void drawButtonText(Graphics& g,TextButton& b,bool hover,bool down)override{
        auto id=b.getComponentID();
        if(id=="brand"){
            if(hover||b.hasKeyboardFocus(true)){
                g.setColour(col("focus"));g.drawRoundedRectangle(b.getLocalBounds().reduced(2).toFloat(),5,2);
            }
            return;
        }
        bool big=id=="start",primary=big||id=="apply",on=b.getToggleState(),active=b.isEnabled();
        auto area=b.getLocalBounds();
        auto r=area.reduced(2,2).withTrimmedRight(primary?4:2).withTrimmedBottom(primary?4:2);
        float press=float(b.getProperties().getWithDefault("press",down?1.f:0.f));
        auto move=roundToInt(press*(primary?4:2));
        auto angle=primary?-.017f:id=="scope"?-.034f:id=="help"||id=="detect"||id=="cut"?.023f:0.f;
        g.addTransform(AffineTransform::rotation(angle,float(area.getCentreX()),float(area.getCentreY())));
        g.setColour(col("ink"));
        if(active&&id!="scope")g.fillRect(r.translated(primary?4:2,primary?4:2));
        r.translate(move,move);
        auto bg=col(!active?"disabled":id=="scope"?"yellow":primary?(hover?"pressed":"red"):on?"ink":hover?"hover":"card");
        g.setColour(bg);g.fillRect(r);
        g.setTiledImageFill(primary?fibres:grain,0,0,primary?.95f:.65f);g.fillRect(r);
        if(id!="scope"){g.setColour(col(!active?"muted":b.hasKeyboardFocus(true)?"focus":"ink"));g.drawRect(r,2);}
        if(b.hasKeyboardFocus(true)){g.setColour(col("focus"));g.drawRect(r.expanded(2),2);}
        if(id=="cut"&&scissors&&!on){
            scissors->drawWithin(g,r.removeFromLeft(28).reduced(4).translated(2,0).toFloat(),RectanglePlacement::centred,1);
        }
        auto label=b.getProperties().getWithDefault("caption",b.getButtonText()).toString();
        text(g,label,r.reduced(3,0),big?25.f:primary?18.f:r.getHeight()>=35?16.f:14.f,
             active?(primary||on?"card":"ink"):"muted",primary||id=="scope"?900:700);
    }
};
