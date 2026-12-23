// SPDX-License-Identifier: AGPL-3.0-only
#include <juce_audio_processors/juce_audio_processors.h>
#include "plugin.h"
#include "../../core/eq/band.h"
#include <complex>
#include "theme.h"
#include "collage.h"

using namespace juce;
#include "slider.h"
namespace equi {
using State = AudioProcessorValueTreeState;

static State::ParameterLayout layout(const ct_param *p, int n) {
    State::ParameterLayout l;
    for (int i = 0; i < n; ++i) {
        auto &a = p[i];
        ParameterID id(a.id, 1);
        if (a.step == 1 && a.min_value == 0 && a.max_value == 1)
            l.add(std::make_unique<AudioParameterBool>(id, String::fromUTF8(a.name), a.default_value != 0));
        else
            l.add(std::make_unique<AudioParameterFloat>(
                id, String::fromUTF8(a.name), NormalisableRange<float>(a.min_value, a.max_value, a.step),
                a.default_value, AudioParameterFloatAttributes().withLabel(String::fromUTF8(a.unit))));
    }
    return l;
}

struct Processor final : AudioProcessor {
    CTCore api;
    String title, role;
    std::vector<CTPreset> presets;
    int count = 0;
    std::atomic<int> program{0};
    const ct_param *params;
    void *h;
    State state;
    std::vector<std::atomic<float> *> raw;
    static constexpr int fftSize = 4096;
    std::atomic<float> ring[2][fftSize]{};
    std::atomic<unsigned> head{0};
    std::atomic<double> rate{48000};
    bool ready = false;
    static BusesProperties buses() {
        auto b = BusesProperties()
                     .withInput("In", AudioChannelSet::stereo(), true)
                     .withOutput("Out", AudioChannelSet::stereo(), true);
        return b;
    }
    Processor(CTCore a, const char *name, const char *tag, std::vector<CTPreset> ps)
        : AudioProcessor(buses()), api(a), title(String::fromUTF8(name)), role(String::fromUTF8(tag)),
          presets(std::move(ps)), params(api.params(&count)), h(api.create()),
          state(*this, nullptr, "ScissorEqState", layout(params, count)) {
        for (auto &channel : ring)
            for (auto &v : channel)
                v.store(0);
        if (presets.empty())
            presets.push_back({"原始設定", {}});
        for (int i = 0; i < count; ++i)
            raw.push_back(state.getRawParameterValue(params[i].id));
    }
    ~Processor() override { api.destroy(h); }
    bool isBusesLayoutSupported(const BusesLayout &l) const override {
        auto out = l.getMainOutputChannelSet();
        return (out == AudioChannelSet::mono() || out == AudioChannelSet::stereo()) &&
               out == l.getMainInputChannelSet();
    }
    void sync(bool bypass = false) {
        for (int i = 0; i < count; ++i)
            api.set(h, i, bypass && params[i].advanced < 0 ? 1.f : raw[i]->load());
    }
    void prepareToPlay(double sr, int block) override {
        if (!h)
            return;
        rate.store(sr);
        sync();
        ready = api.prepare(h, sr, jmax(1, block), getTotalNumOutputChannels()) != 0;
        setLatencySamples(ready ? api.latency(h) : 0);
    }
    void reset() override {
        if (ready)
            api.reset(h);
    }
    void releaseResources() override { ready = false; }
    void render(AudioBuffer<float> &b, bool bypass) {
        ScopedNoDenormals guard;
        if (!ready || !b.getNumSamples() || b.getNumChannels() < getTotalNumOutputChannels())
            return;
        sync(bypass);
        const int main = getTotalNumOutputChannels();
        float *audio[2] = {b.getWritePointer(0), b.getWritePointer(main - 1)};
        auto w = head.load(std::memory_order_relaxed);
        for (int i = 0; i < b.getNumSamples(); ++i, ++w) {
            for (int k = 0; k < 2; ++k)
                ring[k][w % fftSize].store(audio[k % main][i], std::memory_order_relaxed);
        }
        head.store(w, std::memory_order_release);
        api.process(h, audio, b.getNumSamples());
    }
    void processBlock(AudioBuffer<float> &b, MidiBuffer &) override { render(b, false); }
    void processBlockBypassed(AudioBuffer<float> &b, MidiBuffer &) override { render(b, true); }
    AudioProcessorParameter *getBypassParameter() const override { return state.getParameter("bypass"); }
    bool acceptsMidi() const override { return false; }
    bool producesMidi() const override { return false; }
    double getTailLengthSeconds() const override { return 0; }
    const String getName() const override { return title; }
    int getNumPrograms() override { return (int)presets.size(); }
    int getCurrentProgram() override { return program; }
    const String getProgramName(int i) override {
        return isPositiveAndBelow(i, getNumPrograms()) ? String::fromUTF8(presets[i].name) : String();
    }
    void changeProgramName(int, const String &) override {}
    void setCurrentProgram(int i) override {
        if (!isPositiveAndBelow(i, getNumPrograms()))
            return;
        program = i;
        auto &v = presets[i].values;
        for (int j = 0; j < count; ++j)
            if (params[j].advanced >= 0) {
                auto *a = state.getParameter(params[j].id);
                a->setValueNotifyingHost(
                    a->convertTo0to1(j < (int)v.size() ? v[j] : params[j].default_value));
            }
    }
    void getStateInformation(MemoryBlock &b) override {
        auto tree = state.copyState();
        tree.setProperty("preset", program.load(), nullptr);
        copyXmlToBinary(*tree.createXml(), b);
    }
    void setStateInformation(const void *d, int n) override {
        if (auto xml = getXmlFromBinary(d, n); xml && xml->hasTagName(state.state.getType())) {
            auto tree = ValueTree::fromXml(*xml);
            program = jlimit(0, getNumPrograms() - 1, (int)tree.getProperty("preset", 0));
            state.replaceState(tree);
        }
    }
    bool hasEditor() const override { return true; }
    AudioProcessorEditor *createEditor() override;
};

#include "editor.h"
} // namespace equi
juce::AudioProcessor *JUCE_CALLTYPE createPluginFilter() {
    return new equi::Processor({"eq", nullptr, ct_eq_create, ct_eq_prepare, ct_eq_set_param, ct_eq_process,
                                ct_eq_latency, ct_eq_reset, ct_eq_destroy, ct_eq_params, ct_eq_meter},
                               JucePlugin_Name, CT_ROLE, {{"原始設定", {}}});
}
