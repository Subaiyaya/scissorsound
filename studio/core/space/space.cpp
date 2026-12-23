// SPDX-License-Identifier: AGPL-3.0-only
// Portions Copyright (c) 2024 Ghost Note Engineering Ltd, MIT. See NOTICE.
#include "ct.h"
#include <atomic>
#include <algorithm>
#include <cmath>
#include <new>
#include <vector>

namespace {
enum { Size, Time, Distance, Brightness, LowCut, Predelay, Bypass, Count };
constexpr ct_param table[] = {
    {"size", "大小", "%", 0, 100, 42, .1f, 0},     {"decay", "長短", "s", .25f, 6, 1.65f, .01f, 0},
    {"distance", "遠近", "%", 0, 100, 18, .1f, 0}, {"brightness", "亮暗", "%", 0, 100, 58, .1f, 0},
    {"lowcut", "低切", "Hz", 20, 650, 145, 1, 1},  {"predelay", "預延遲", "ms", 0, 180, 32, .1f, 1},
    {"bypass", "旁通", "", 0, 1, 0, 1, -1}};
static_assert(std::atomic<float>::is_always_lock_free);
constexpr int Lines = 6;
constexpr double pi = 3.141592653589793;
float db(float x) {
    return 20 * std::log10(std::max(1.e-6f, x));
}
// CloudSeed Hp1/Lp1 cutoff mapping, with symmetric denormal handling.
double poleMix(double hz, double sr) {
    const double b = 2 - std::cos(2 * pi * hz / sr);
    return 1 - (b - std::sqrt(b * b - 1));
}
struct Ring {
    std::vector<float> buffer;
    int write = 0;
    void prepare(int size) {
        buffer.resize(size + 1);
        clear();
    }
    void clear() {
        std::fill(buffer.begin(), buffer.end(), 0.f);
        write = 0;
    }
    void push(float x) {
        buffer[write] = x;
        if (++write == int(buffer.size()))
            write = 0;
    }
    float read(int samples) const {
        int i = write - 1 - samples;
        if (i < 0)
            i += int(buffer.size());
        return buffer[i];
    }
};
// CloudSeed ModulatedAllpass::ProcessNoMod. Indexing starts at zero here.
struct Diffuser {
    Ring ring;
    float tick(float x, float feedback) {
        auto out = ring.buffer[ring.write];
        auto in = x + out * feedback;
        ring.push(in);
        return out - in * feedback;
    }
    void prepare(double samples) { ring.prepare(int(std::lround(samples)) - 1); }
};
// Crossfade two stationary reads. Coalesce successive requests during a fade.
struct Tap {
    Ring ring;
    int from = -1, to = -1, step = 0, duration = 1;
    void prepare(int maxDelay, int fade) {
        ring.prepare(maxDelay);
        duration = fade;
    }
    void clear() {
        ring.clear();
        from = to = -1;
        step = 0;
    }
    float tick(float x, int requested) {
        ring.push(x);
        if (from < 0)
            from = to = requested;
        if (to == from) {
            if (requested == from)
                return ring.read(from);
            to = requested;
            step = 0;
        }
        float a = float(++step) / duration;
        a = a * a * (3 - 2 * a);
        auto y = ring.read(from) * (1 - a) + ring.read(to) * a;
        if (step == duration)
            from = to;
        return y;
    }
};
struct Line {
    Tap delay;
    Diffuser post[3];
    float filtered = 0;
    double seconds = 0, feedback = 0, target = 0;
    int samples = 0;
    void clear() {
        delay.clear();
        for (auto &f : post)
            f.ring.clear();
        filtered = 0;
        feedback = target = 0;
    }
    void prepare(double rate, int i, int ch) {
        // Fixed, decorrelated seeds within CloudSeed's 0.5 .. 1.5 spread.
        constexpr double spread[2][Lines] = {{.559, .773, .947, 1.081, 1.227, 1.459},
                                             {.613, .719, .897, 1.133, 1.279, 1.391}};
        seconds = spread[ch][i];
        delay.prepare(int(rate * .15), int(rate * .055));
        for (int k = 0; k < 3; ++k)
            post[k].prepare(rate * (.00137 + .000271 * ((i * 7 + k * 11 + ch * 3) % 19)));
    }
    void set(double sr, double size, double time, bool init) {
        samples = int(std::round(sr * (.016 + .00078 * size) * seconds));
        // The phase of an N-sample allpass winds N times around the unit circle.
        // Its mean group delay is N samples. Include all diffusion stages and
        // the feedback register in CloudSeed's -60 dB per decay-time formula.
        double trip = samples + 1.;
        for (const auto &stage : post)
            trip += double(stage.ring.buffer.size());
        target = std::pow(10., -3. * trip / (sr * time));
        if (init)
            feedback = target;
    }
    float tick(float input, double lp, double glide) {
        feedback += glide * (target - feedback);
        // One-sample feedback register instead of a host-block FIFO.
        float y = delay.tick(input + filtered * float(feedback), samples);
        for (auto &f : post)
            y = f.tick(y, .59f);
        filtered += float(lp * (y - filtered));
        if (std::abs(filtered) < 1.e-20f)
            filtered = 0;
        return filtered;
    }
};
struct Channel {
    Line lines[Lines];
    Diffuser early[5];
    Tap pre;
    double low = 0;
    void prepare(double rate, int ch) {
        pre.prepare(int(std::ceil(.18 * rate)), int(rate * .032));
        constexpr double ms[] = {1.97, 3.17, 5.23, 7.91, 11.71};
        for (int i = 0; i < 5; ++i)
            early[i].prepare(rate * .001 * (ms[i] + ch * (.11 + .073 * i)));
        for (int i = 0; i < Lines; ++i)
            lines[i].prepare(rate, i, ch);
    }
    void clear() {
        low = 0;
        pre.clear();
        for (auto &d : early)
            d.ring.clear();
        for (auto &l : lines)
            l.clear();
    }
    float tick(float x, int pd, double hp, double lp, double smooth) {
        low += hp * (x - low);
        if (std::abs(low) < 1.e-20)
            low = 0;
        float y = pre.tick(float(x - low), pd);
        for (auto &f : early)
            y = f.tick(y, .62f);
        float sum = 0;
        for (auto &line : lines)
            sum += line.tick(y, lp, smooth);
        return .21f * y + .72f * sum / std::sqrt(float(Lines));
    }
};
struct Engine {
    std::atomic<float> params[Count], meters[2];
    Channel c[2];
    double rate = 0, smooth = 0, hp = 0, lp = 0, dry = 1, wet = 0;
    int channels = 0;
    bool first = true, started = false;
    double effectMix = 1;
    Engine() {
        for (int i = 0; i < Count; ++i)
            params[i] = table[i].default_value;
        meters[0] = meters[1] = -120;
    }
    void clear() {
        for (int j = 0; j < channels; ++j)
            c[j].clear();
        first = true;
        started = false;
        meters[0] = meters[1] = -120;
    }
    void run(float **audio, int n) {
        float p[Count];
        for (int i = 0; i < Count; ++i)
            p[i] = params[i].load(std::memory_order_relaxed);
        double h = poleMix(p[LowCut], rate);
        double l = poleMix(1400 * std::pow(12., p[Brightness] * .01), rate);
        const double mix = p[Distance] * (pi / 200), d = std::cos(mix), w = std::sin(mix);
        const int pd = int(std::round(p[Predelay] * .001 * rate));
        for (int j = 0; j < channels; ++j)
            for (auto &line : c[j].lines)
                line.set(rate, p[Size], p[Time], first);
        if (first) {
            hp = h;
            lp = l;
            dry = d;
            wet = w;
            first = false;
        }
        float inPeak = 0, outPeak = 0;
        for (int i = 0; i < n; ++i) {
            hp += smooth * (h - hp);
            lp += smooth * (l - lp);
            dry += smooth * (d - dry);
            wet += smooth * (w - wet);
            float x[2]{};
            for (int j = 0; j < channels; ++j) {
                auto v = audio[j][i];
                x[j] = std::isfinite(v) ? std::clamp(v, -64.f, 64.f) : 0;
                inPeak = std::max(inPeak, std::abs(x[j]));
            }
            // 首個非靜音樣本直接套用初值，之後以 5 ms 交叉淡化，允許中途反向。
            const double targetMix = p[Bypass] > .5f ? 0. : 1.;
            if (!started) {
                effectMix = targetMix;
                started = x[0] != 0 || x[1] != 0;
            } else {
                const double step = 200. / rate;
                effectMix += std::clamp(targetMix - effectMix, -step, step);
            }
            for (int j = 0; j < channels; ++j) {
                float send = channels == 2 ? .8f * x[j] + .2f * x[1 - j] : x[j];
                double y = dry * x[j] + wet * c[j].tick(send, pd, hp, lp, smooth);
                if (effectMix > 0) {
                    const double processed = std::clamp(y, -64., 64.);
                    audio[j][i] = float(effectMix == 1 ? processed : (1 - effectMix) * x[j] + effectMix * processed);
                }
                outPeak = std::max(outPeak, std::abs(audio[j][i]));
            }
        }
        meters[0] = db(inPeak);
        meters[1] = db(outPeak);
    }
};
} // namespace
void *ct_space_create() {
    return new (std::nothrow) Engine;
}
int ct_space_prepare(void *h, double r, int n, int ch) {
    if (!h || !(r >= 44100 && r <= 192000) || n < 1 || ch < 1 || ch > 2)
        return 0;
    auto &e = *static_cast<Engine *>(h);
    e.channels = 0;
    try {
        for (int j = 0; j < ch; ++j)
            e.c[j].prepare(r, j);
    } catch (...) {
        return 0;
    }
    e.rate = r;
    e.channels = ch;
    e.smooth = 1 - std::exp(-1 / (.012 * r));
    e.clear();
    return 1;
}
void ct_space_set_param(void *h, int i, float v) {
    if (!h || i < 0 || i >= Count || !std::isfinite(v))
        return;
    const auto &a = table[i];
    static_cast<Engine *>(h)->params[i] = std::clamp(v, a.min_value, a.max_value);
}
void ct_space_process(void *h, float **x, int n) {
    auto *e = static_cast<Engine *>(h);
    if (e && e->channels && x && x[0] && (e->channels == 1 || x[1]) && n > 0)
        e->run(x, n);
}
int ct_space_latency(void *) {
    return 0;
}
void ct_space_reset(void *h) {
    if (h)
        static_cast<Engine *>(h)->clear();
}
void ct_space_destroy(void *h) {
    delete static_cast<Engine *>(h);
}
const ct_param *ct_space_params(int *n) {
    if (n)
        *n = Count;
    return table;
}
float ct_space_meter(void *h, int i) {
    return h && i >= 0 && i < 2 ? static_cast<Engine *>(h)->meters[i].load() : (i == 2 ? 0.f : -120.f);
}
