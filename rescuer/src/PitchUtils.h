// OpenTune contributors (YuFeng926/OpenTune), AGPL-3.0.
// 2026-12-19 蘇白改作。保留對數音高內插，獨立命名空間，固定 A4 = 440 Hz。
#pragma once
#include <algorithm>
#include <cmath>
#include <vector>
namespace pt {
inline float mixRetune(float shiftedF0, float targetF0, float retuneSpeed) {
    if (shiftedF0 <= 0.0f) return targetF0;
    if (targetF0 <= 0.0f) return shiftedF0;
    float logDeviation = std::log2(shiftedF0) - std::log2(targetF0);
    float scaledDeviation = logDeviation * (1.0f - std::clamp(retuneSpeed, 0.f, 1.f));
    return std::pow(2.0f, std::log2(targetF0) + scaledDeviation);
}
inline float freqToMidi(float freq) {
    if (freq <= 0.0f) return 0.0f;
    return 69.0f + 12.0f * std::log2(freq / 440.f);
}
// 不納入無聲與顫音起落兩端。以緩變格的中位數估計中心，缺少穩態時退回有聲中位數。
inline float stableMidi(const std::vector<float>& hz,int a,int b,float fallback){
    a=std::max(0,a);b=std::min(int(hz.size()),b);
    int trim=std::min(8,std::max(0,(b-a)/8));
    std::vector<float> voiced,steady;
    for(int i=a;i<b;++i)if(hz[i]>0){
        float pitch=freqToMidi(hz[i]);voiced.push_back(pitch);
        if(i<=a||i>=b-1||i<a+trim||i>=b-trim||!hz[i-1]||!hz[i+1])continue;
        float slope=std::abs(freqToMidi(hz[i+1])-freqToMidi(hz[i-1]));
        if(slope<.5f)steady.push_back(pitch);
    }
    if(voiced.empty())return fallback;
    auto& v=steady.size()>=std::max<size_t>(2,voiced.size()/4)?steady:voiced;
    auto mid=v.begin()+v.size()/2;
    std::nth_element(v.begin(),mid,v.end());
    float value=v.size()%2?*mid:(*mid+*std::max_element(v.begin(),mid))*.5f;
    return std::clamp(value,1.f,127.f);
}
inline float midiToFreq(float midi) {
    if (midi <= 0.0f) return 0.0f;
    return 440.f * std::pow(2.0f, (midi - 69.0f) / 12.0f);
}
}
