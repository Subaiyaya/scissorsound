// SPDX-License-Identifier: AGPL-3.0-only
#include "ct.h"
#include "scales.h"
#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdint>
#include <new>
#include <vector>
namespace magnet {
using namespace std;
static_assert(atomic<float>::is_always_lock_free);
constexpr double pi = 3.141592653589793;
constexpr ct_param specs[] = {{"root", "調性", "", 0, 11, 0, 1, 0},
                              {"scale", "音階", "", 0, 9, 2, 1, 0},
                              {"key0", "音 C", "", 0, 1, 1, 1, 1},
                              {"key1", "音 C#", "", 0, 1, 1, 1, 1},
                              {"key2", "音 D", "", 0, 1, 1, 1, 1},
                              {"key3", "音 D#", "", 0, 1, 1, 1, 1},
                              {"key4", "音 E", "", 0, 1, 1, 1, 1},
                              {"key5", "音 F", "", 0, 1, 1, 1, 1},
                              {"key6", "音 F#", "", 0, 1, 1, 1, 1},
                              {"key7", "音 G", "", 0, 1, 1, 1, 1},
                              {"key8", "音 G#", "", 0, 1, 1, 1, 1},
                              {"key9", "音 A", "", 0, 1, 1, 1, 1},
                              {"key10", "音 A#", "", 0, 1, 1, 1, 1},
                              {"key11", "音 B", "", 0, 1, 1, 1, 1},
                              {"speed", "修音速度", "ms", 0, 200, 20, 1, 0},
                              {"elastic", "滑音彈性", "%", 0, 100, 30, 1, 0},
                              {"sustain", "長音穩定", "%", 0, 100, 50, 1, 0},
                              {"shift", "移調開關", "", 0, 1, 0, 1, 0},
                              {"pitch", "移調", "半音", -12, 12, 0, 1, 0},
                              {"formant", "共振峰", "半音", -6, 6, 0, .1f, 0},
                              {"shiftmix", "移調混合", "%", 0, 100, 100, 1, 0},
                              {"bypass", "旁通", "", 0, 1, 0, 1, -1}};
struct Grain {
    double time = 0, source = 0, rate = 1, gain = 1;
    bool voiced = false;
};
struct Voice {
    Grain left, right;
    double width = 1;
};
struct Motion {
    int64_t now = 0;
    int tick = 0, missing = 0, octaves = 0, input = 0, candidate = 0, stable = 0, target = -1;
    double power[3]{}, lp = 0, filtered = 0, period = 0, confidence = 0, slow = 0, age = 0, tune = 0, mix = 0,
                       dry = 0;
    double semitones = 0, formantRate = 1;
    bool singing = false;
    Voice main, shifted;
};
double vertex(double a, double b, double c) {
    double d = a + c - 2 * b;
    return d < 0 ? .5 * (a - c) / d : 0;
}
double similarity(const float *a, const float *b, int len, int stride = 1) {
    float xy = 0, energy = 0;
    for (int i = 0; i < len; i += stride) {
        xy += a[i] * b[i];
        energy += a[i] * a[i] + b[i] * b[i];
    }
    return 2. * xy / (energy + 1e-15);
}
// Mirrored storage keeps correlation windows contiguous across a wrap.
struct Ring {
    vector<float> data;
    int mask = 0;
    void init(double sr) {
        int size = 1;
        while (size < sr * .3)
            size *= 2;
        mask = size - 1;
        data.resize(size * 2);
    }
    void put(int64_t t, float x) {
        int j = int(t & mask);
        data[j] = data[j + mask + 1] = x;
    }
    const float *end(int64_t t) const { return data.data() + (t & mask) + mask + 2; }
    float get(int64_t t) const { return data[t & mask]; }
};
struct Engine {
    atomic<float> param[22]{}, meters[9]{};
    float p[22]{}, kernel[513][16]{};
    unsigned allowed = 0;
    Ring audio[2], low, coarse;
    Motion s;
    double sr = 0, alpha = 0;
    int channels = 0, delay = 0, D = 1, hop = 1, first = 0, last = 0, window = 0;
    Engine() {
        for (int i = 0; i < 22; i++)
            param[i] = specs[i].default_value;
        for (int j = 0; j <= 512; j++) {
            double sum = 0;
            for (int k = 0; k < 16; k++) {
                double x = k - 7 - j / 512.;
                sum += (kernel[j][k] =
                            float((x == 0 ? 1 : sin(pi * x) / (pi * x)) * (.5 + .5 * cos(pi * x / 8))));
            }
            for (float &x : kernel[j])
                x = float(x / sum);
        }
    }
    void clear() {
        s = {};
        s.main.right.source = -delay;
        for (auto r : {&audio[0], &audio[1], &low, &coarse})
            fill(r->data.begin(), r->data.end(), 0.f);
        for (int i = 0; i < 9; ++i)
            meters[i] = (i == 5 || i == 6) ? -1.f : (i < 2 || i == 3 || i == 4) ? -120.f : 0.f;
    }
    void setup(double rate, int count) {
        sr = rate;
        channels = count;
        delay = lround(sr * .010);
        D = max(1, int(lround(sr / 12000)));
        double sampleRate = sr / D;
        hop = lround(.00133 * sampleRate);
        window = lround(sampleRate * .005);
        first = int(sampleRate / 1050);
        last = int(ceil(sampleRate / 62));
        alpha = 1 - exp(-2 * pi * 2600 / sr);
        for (auto r : {&audio[0], &audio[1], &low})
            r->init(sr);
        coarse.init(sampleRate);
        clear();
    }
    float read(const Ring &r, double t) const {
        int64_t n = int64_t(floor(t));
        double phase = (t - n) * 512;
        int j = min(511, int(phase));
        float f = float(phase - j);
        auto a = r.end(n + 8) - 16;
        float out = 0;
        for (int i = 0; i < 16; ++i)
            out += a[i] * (kernel[j][i] + f * (kernel[j + 1][i] - kernel[j][i]));
        return out;
    }
    void detect() {
        auto e = coarse.end(s.now / D);
        double energy = 0;
        for (int i = 1; i <= window; i++)
            energy += e[-i] * e[-i];
        if (energy < 1e-6 * window) {
            s.period = s.confidence = 0;
            s.octaves = s.missing = 0;
            return;
        }
        double scores[400]{}, best = 0;
        for (int l = first - 1; l <= last + 1; l++) {
            int w = max(window, 5 * l / 4);
            scores[l] = similarity(e - w, e - w - l, w);
        }
        auto peak = [&](int i) { return scores[i] > scores[i - 1] && scores[i] >= scores[i + 1]; };
        for (int l = first; l <= last; l++)
            if (peak(l))
                best = max(best, scores[l]);
        s.confidence = min(best, 1.);
        if (best < (s.period ? .60 : .80)) {
            if (++s.missing >= 2 || best < .4)
                s.period = 0;
            s.octaves = 0;
            return;
        }
        s.missing = 0;
        int lag = first;
        for (; lag <= last; lag++) {
            bool near = s.period && abs(lag * D - s.period) < .12 * s.period;
            if (peak(lag) && scores[lag] >= best * (near ? .95 : .97))
                break;
        }
        double center = D * (lag + vertex(scores[lag - 1], scores[lag], scores[lag + 1]));
        int w = int(max(sr * .005, center * 1.25)), radius = D + 1, start = lround(center) - radius, top = 0;
        auto a = low.end(s.now) - w;
        for (int k = 0; k <= 2 * radius; k++) {
            scores[k] = similarity(a, a - start - k, w);
            if (scores[k] > scores[top])
                top = k;
        }
        double t = start + top;
        if (top && top < 2 * radius)
            t += vertex(scores[top - 1], scores[top], scores[top + 1]);
        if (s.period && abs(abs(log2(t / s.period)) - 1) < .12 && ++s.octaves < 3)
            return;
        s.octaves = 0;
        s.period = clamp(t, sr / 1050, sr / 62);
    }
    double note() const { return s.period ? 69 + 12 * log2(sr / (440 * s.period)) : -1; }
    void correct() {
        double pitch = note(), dt = s.period / sr * exp2(-s.tune / 12);
        if (!s.singing) {
            s.tune = 0;
            s.target = -1;
        }
        if (!s.singing || abs(pitch - s.slow) > 1.2) {
            s.slow = pitch;
            s.age = 0;
        }
        s.singing = true;
        s.slow += (pitch - s.slow) * (1 - exp(-dt / .09));
        double elasticity = .01 * p[15] * (1 - .01 * p[16] * clamp((s.age - .15) / .35, 0., 1.));
        double ref = pitch + elasticity * (s.slow - pitch);
        auto valid = [&](int k) { return k >= 0 && (allowed & (1u << (k % 12))); };
        int closest = -1;
        for (int k = int(ref) - 12; k <= int(ref) + 12; k++)
            if (valid(k) && (closest < 0 || abs(k - ref) < abs(closest - ref)))
                closest = k;
        if (!valid(s.target) || abs(closest - ref) + .15 < abs(s.target - ref)) {
            if (s.target != closest)
                s.age = 0;
            s.target = closest;
        }
        s.age += dt;
        s.tune += ((s.target < 0 ? 0 : s.target - ref) - s.tune) * (p[14] ? 1 - exp(-1000 * dt / p[14]) : 1);
    }
    double align(double source, double step) const {
        int width = int(s.period), span = clamp(width / 50, 2, 20);
        int64_t base = int64_t(floor(source)), candidate = base + llround(step);
        int offset = int(min<int64_t>(width / 2, s.now - candidate - span));
        auto x = low.end(base + offset) - width;
        double score[41];
        int peak = 0;
        for (int i = 0; i <= 2 * span; i++) {
            score[i] = similarity(x, low.end(candidate + offset + i - span) - width, width, 2);
            if (score[i] > score[peak])
                peak = i;
        }
        if (score[peak] > .7 && peak && peak < 2 * span)
            return round(step) + peak - span + vertex(score[peak - 1], score[peak], score[peak + 1]);
        return step;
    }
    void advance(Voice &v, bool main) {
        v.left = v.right;
        if (!s.period) {
            if (main) {
                s.singing = false;
                s.target = -1;
                s.tune = 0;
            }
            v.width = round(.004 * sr);
            double t = v.left.time + v.width;
            v.right = {t, t - delay};
            return;
        }
        if (main)
            correct();
        double ratio = exp2((s.tune + (main ? 0 : s.semitones)) / 12);
        double rate = main ? 1 : s.formantRate;
        double interval = s.period / ratio;
        v.width = min(interval, s.period);
        double t = v.left.time + interval;
        double aim = max(double(delay), 9 + max(0., (rate - 1) * s.period) + s.period * .5);
        double cycles = round((t - aim - v.left.source) / s.period);
        double step = cycles * s.period;
        if (cycles >= 1)
            step = align(v.left.source, step);
        v.right = {t, v.left.source + step, rate, sqrt(max(ratio, 1 / ratio)), true};
    }
    float sample(const Voice &v, const Ring &r, float dry) const {
        if (!v.left.voiced && !v.right.voiced)
            return dry;
        auto part = [&](const Grain &g) {
            double dt = s.now - g.time;
            if (abs(dt) >= v.width)
                return 0.;
            double pos = g.source + dt * g.rate;
            // Bound the interpolation support during sudden formant or period changes.
            pos = min(pos, double(s.now - 8));
            return (.5 + .5 * cos(pi * dt / v.width)) * g.gain * read(r, pos);
        };
        return float(part(v.left) + part(v.right));
    }
    void analyse(double l, double r) {
        double values[] = {(l + r) * .5, l, r};
        for (int i = 0; i < 3; i++)
            s.power[i] += (values[i] * values[i] - s.power[i]) * (100 / sr);
        int dominant = s.power[1] >= s.power[2] ? 1 : 2;
        int desired = s.power[0] < .25 * s.power[dominant] ? dominant : 0;
        if (desired != s.candidate) {
            s.candidate = desired;
            s.stable = 0;
        }
        if (s.stable < sr * .05)
            ++s.stable;
        else
            s.input = desired;
        s.lp += alpha * (values[s.input] - s.lp);
        s.filtered += alpha * (s.lp - s.filtered);
        low.put(s.now, float(s.filtered));
        if (s.now % D == 0) {
            coarse.put(s.now / D, float(s.filtered));
            if (++s.tick >= hop) {
                s.tick = 0;
                detect();
            }
        }
    }
    void run(float **io, int n) noexcept {
        for (int i = 0; i < 22; i++)
            p[i] = param[i].load(memory_order_relaxed);
        allowed = scaleMask(int(p[0]), int(p[1]));
        if (!p[1])
            for (int i = 0; i < 12; i++)
                if (p[2 + i])
                    allowed |= 1u << i;
        const double requestedRate = exp2(p[19] / 12.);
        const double requestedMix = p[17] * p[20] * .01;
        float in = 0, out = 0;
        for (int i = 0; i < n; i++, s.now++) {
            for (int ch = 0; ch < channels; ch++) {
                float x = io[ch][i];
                x = isfinite(x) ? clamp(x, -16.f, 16.f) : 0.f;
                in = max(in, abs(x));
                audio[ch].put(s.now, x);
            }
            analyse(audio[0].get(s.now), audio[channels - 1].get(s.now));
            if (s.now >= s.main.right.time)
                advance(s.main, true);
            auto ramp = [](double x, double y, double d) { return x + clamp(y - x, -d, d); };
            // Only replace independent centres with the main voice at zero weight.
            // Latch the old pitch and formant during a simultaneous stop / preset change.
            if (!s.mix) {
                s.shifted = s.main;
                s.semitones = p[18];
                s.formantRate = requestedRate;
            }
            const bool realign = s.semitones != 0 && p[18] == 0;
            if (!realign && requestedMix > 0) {
                s.semitones = p[18];
                s.formantRate = ramp(s.formantRate, requestedRate, 50 / sr);
            }
            s.mix = ramp(s.mix, realign ? 0. : requestedMix, 125 / sr);
            s.dry = ramp(s.dry, p[21], 200 / sr);
            if (s.mix) {
                if (!s.semitones) {
                    s.shifted = s.main;
                    double f = s.formantRate;
                    if (s.shifted.left.voiced)
                        s.shifted.left.rate = f;
                    if (s.shifted.right.voiced)
                        s.shifted.right.rate = f;
                } else if (s.now >= s.shifted.right.time)
                    advance(s.shifted, false);
            }
            for (int ch = 0; ch < channels; ch++) {
                auto &r = audio[ch];
                float raw = r.get(s.now - delay);
                double y = sample(s.main, r, raw);
                if (s.mix)
                    y += s.mix * (sample(s.shifted, r, raw) - y);
                io[ch][i] = s.dry == 1 ? raw : float(y + s.dry * (raw - y));
                out = max(out, abs(io[ch][i]));
            }
        }
        meters[0] = 20 * log10(max(in, 1e-6f));
        meters[1] = 20 * log10(max(out, 1e-6f));
        meters[5] = float(note());
        meters[6] = s.period ? float(s.target) : -1.f;
        meters[7] = s.period ? float(100 * s.tune) : 0.f;
        meters[8] = float(s.confidence);
    }
};
} // namespace magnet
using magnet::Engine;
using magnet::specs;
void *ct_magnet_create() { return new (std::nothrow) Engine; }
int ct_magnet_prepare(void *h, double sr, int block, int channels) {
    if (!h || !(sr >= 8000 && sr <= 384000) || block < 1 || channels < 1 || channels > 2)
        return 0;
    try {
        static_cast<Engine *>(h)->setup(sr, channels);
        return 1;
    } catch (const std::bad_alloc &) {
        return 0;
    }
}
void ct_magnet_set_param(void *h, int i, float x) {
    if (!h || i < 0 || i >= 22)
        return;
    const auto &a = specs[i];
    x = std::isfinite(x) ? std::clamp(x, a.min_value, a.max_value) : a.default_value;
    static_cast<Engine *>(h)->param[i].store(std::round(x / a.step) * a.step, std::memory_order_relaxed);
}
void ct_magnet_process(void *h, float **io, int n) {
    auto e = static_cast<Engine *>(h);
    if (e && e->channels && io && n > 0)
        e->run(io, n);
}
int ct_magnet_latency(void *h) { return h ? static_cast<Engine *>(h)->delay : 0; }
void ct_magnet_reset(void *h) {
    if (h)
        static_cast<Engine *>(h)->clear();
}
void ct_magnet_destroy(void *h) { delete static_cast<Engine *>(h); }
const ct_param *ct_magnet_params(int *n) {
    if (n)
        *n = 22;
    return specs;
}
float ct_magnet_meter(void *h, int i) {
    return h && i >= 0 && i < 9 ? static_cast<Engine *>(h)->meters[i].load() : 0;
}
