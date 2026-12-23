// SPDX-License-Identifier: AGPL-3.0-only
#include <juce_audio_processors/juce_audio_processors.h>
#include "plugin.h"
#include "theme.h"
#include "desk.h"

using namespace juce;
namespace spaceui {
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
          state(*this, nullptr, "ScissorSpaceState", layout(params, count)) {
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
        api.process(h, audio, b.getNumSamples());
    }
    void processBlock(AudioBuffer<float> &b, MidiBuffer &) override { render(b, false); }
    void processBlockBypassed(AudioBuffer<float> &b, MidiBuffer &) override { render(b, true); }
    AudioProcessorParameter *getBypassParameter() const override { return state.getParameter("bypass"); }
    bool acceptsMidi() const override { return false; }
    bool producesMidi() const override { return false; }
    double getTailLengthSeconds() const override { return 10; }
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

struct Editor final : ctart::Desk<Processor> {
    explicit Editor(Processor &owner)
        : Desk(owner, JSON::parse(ctart::zh(themeJSON))["tools"]["space"], ctBadgeData) {}

    void paintMeter(Graphics &g) override {
        using namespace ctart;
        const float decay = p.raw[1]->load(), mix = p.raw[2]->load() * .01f, pre = p.raw[5]->load() * .001f;
        const float seconds = jmax(2.f, std::ceil(decay + pre));
        captions(g, zh("空間尾音  /  預估"), zh("長短  ") + String(decay, 2) + " s",
                 zh("0 秒    →    ") + String(seconds, 1) + zh(" 秒"), io());
        type(g, {358, 115, 323, 21},
             zh("預延遲 ") + String(pre * 1000, 1) + zh(" ms    濕聲 ") + String(mix * 100, 1) + "%", axis, 16,
             Justification::centredRight);

        // Illustration of the selected RT60, not an impulse measurement.
        Path envelope;
        bool first = true;
        const float wetHeight = 123 * std::sqrt(mix);
        g.setColour(art.bright);
        for (int i = 0; i <= 640; ++i) {
            float t = seconds * i / 640.f - pre;
            if (t < 0)
                continue;
            // Both the normalized tail and the wet level share a square-root
            // amplitude scale so even the quiet end of the decay stays visible.
            const float level = std::exp(-3.4538776f * t / decay);
            const float x = 39.f + i, y = 242 - 123 * level;
            if (first) {
                envelope.startNewSubPath(x, y);
                first = false;
            } else
                envelope.lineTo(x, y);
            if (i % 4 == 0)
                g.fillRect(x, 242 - wetHeight * level, 2.f, wetHeight * level);
        }
        g.strokePath(envelope, PathStrokeType(2.5f));
    }
};

AudioProcessorEditor *Processor::createEditor() {
    return new Editor(*this);
}
} // namespace spaceui
juce::AudioProcessor *JUCE_CALLTYPE createPluginFilter() {
    return new spaceui::Processor({"space", nullptr, ct_space_create, ct_space_prepare, ct_space_set_param,
                                   ct_space_process, ct_space_latency, ct_space_reset, ct_space_destroy,
                                   ct_space_params, ct_space_meter},
                                  JucePlugin_Name, CT_ROLE,
                                  {{"貼耳主唱", {}},
                                   {"木吉他小房間", {18, .68f, 12, 52, 180, 14}},
                                   {"抒情副歌", {62, 2.35f, 26, 64, 195, 52}},
                                   {"和聲後排", {72, 2.9f, 38, 40, 240, 9}},
                                   {"空靈尾音", {94, 4.6f, 48, 72, 215, 68}}});
}
