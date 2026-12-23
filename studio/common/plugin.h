#pragma once
#include "ct.h"
#include <initializer_list>
#include <vector>
namespace juce { class AudioProcessor; }
using CTKey = void(*)(void*,float**,const float* const*,int);
struct CTCore {
    const char* code;
    CTKey keyed;
    void* (*create)();
    int (*prepare)(void*, double, int, int);
    void (*set)(void*,int,float);
    void (*process)(void*,float**,int);
    int (*latency)(void*);
    void (*reset)(void*);
    void (*destroy)(void*);
    const ct_param* (*params)(int*);
    float (*meter)(void*,int);
    const char* svg=nullptr;
};
struct CTPreset { const char* name; std::vector<float> values; };
juce::AudioProcessor* ctPlugin(CTCore, const char*, const char*, std::vector<CTPreset>);
#if __has_include("ct_badge_data.h")
#include "ct_badge_data.h"
#else
static constexpr const char* ctBadgeData=nullptr;
#endif
#define CT_PLUGIN(t, ...) CT_FACTORY(t,nullptr,__VA_ARGS__)
#define CT_PLUGIN_SC(t, ...) CT_FACTORY(t,ct_##t##_process_sc,__VA_ARGS__)
#define CT_FACTORY(t,sc,...) juce::AudioProcessor* createPluginFilter() { \
 return ctPlugin({#t,sc,ct_##t##_create,ct_##t##_prepare,ct_##t##_set_param,ct_##t##_process, \
 ct_##t##_latency,ct_##t##_reset,ct_##t##_destroy,ct_##t##_params,ct_##t##_meter,ctBadgeData},JucePlugin_Name,CT_ROLE,{__VA_ARGS__}); }
