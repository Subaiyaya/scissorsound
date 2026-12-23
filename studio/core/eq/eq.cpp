// SPDX-License-Identifier: AGPL-3.0-only
#include "ct.h"
#include "band.h"
#include <algorithm>
#include <atomic>
#include <cmath>
#include <new>

namespace {
using namespace barber;
#define BAND(i, f)                                                                                           \
    {"on" #i, "啟用 " #i, "", 0, 1, 0, 1, 0}, {"freq" #i, "頻率 " #i, "Hz", 20, 20000, f, 0.1f, 0},          \
        {"gain" #i, "增益 " #i, "dB", -18, 18, 0, .1f, 0}, {"q" #i, "寬度 Q " #i, "", .25f, 12, 1, .01f, 0}, \
        {"range" #i, "動態量 " #i, "dB", -18, 18, 0, .1f, 1},                                                \
        {"threshold" #i, "門檻 " #i, "dB", -72, 0, -24, .1f, 1}, {"type" #i, "形狀 " #i, "", 0, 4, 0, 1, 1}
constexpr ct_param table[] = {BAND(1, 80),
                              BAND(2, 150),
                              BAND(3, 300),
                              BAND(4, 600),
                              BAND(5, 1200),
                              BAND(6, 2500),
                              BAND(7, 5000),
                              BAND(8, 10000),
                              {"solo", "獨聽頻段", "", 0, Bands, 0, 1, 1},
                              {"bypass", "旁通", "", 0, 1, 0, 1, -1}};
static_assert(std::size(table) == Bypass + 1);
static_assert(std::atomic<float>::is_always_lock_free);
float db(double peak) {
    return float(20 * std::log10(std::max(1.e-6, peak)));
}
void glide(double &x, double target, double speed) {
    x = std::abs(target - x) < 1.e-7 ? target : x + speed * (target - x);
}
struct Band {
    SVF det[2], filter[2];
    double freq = 0, q = 0, gain = 0, env = 0, mix = 0, listen = 0, dynamic = 0;
    int shape = 0;
    Coeff bp{}, c{};
};
struct Engine {
    std::atomic<float> params[Bypass + 1], meters[CT_METERS + Bands];
    Band b[Bands];
    double rate = 0, smooth = 0, attack = 0, release = 0;
    int channels = 0;
    bool first = true, started = false;
    double effectMix = 1;
    Engine() {
        for (int i = 0; i <= Bypass; ++i)
            params[i] = table[i].default_value;
        clear();
    }
    void clear() {
        for (auto &slot : b)
            slot = Band{};
        for (auto &m : meters)
            m = 0;
        meters[0] = meters[1] = meters[3] = meters[4] = -120;
        first = true;
        started = false;
    }
    void run(float **audio, int n) {
        float p[Bypass + 1];
        for (int j = 0; j <= Bypass; ++j)
            p[j] = params[j].load(std::memory_order_relaxed);
        const bool bypass = p[Bypass] > .5f;
        const int solo = int(p[Solo]);
        double peak = 0, out = 0, reduction = 0;
        for (int i = 0; i < n; ++i) {
            double dry[2]{}, x[2]{}, audition[2]{}, soloMix = 0;
            for (int j = 0; j < channels; ++j) {
                float v = audio[j][i];
                dry[j] = x[j] = std::isfinite(v) ? std::clamp(v, -64.f, 64.f) : 0.f;
                peak = std::max(peak, std::abs(x[j]));
            }
            // 首個非靜音樣本直接套用初值，之後以 5 ms 交叉淡化，允許中途反向。
            const double targetMix = p[Bypass] > .5f ? 0. : 1.;
            if (!started) {
                effectMix = targetMix;
                started = dry[0] != 0 || dry[1] != 0;
            } else {
                const double step = 200. / rate;
                effectMix += std::clamp(targetMix - effectMix, -step, step);
            }
            for (int k = 0; k < Bands; ++k) {
                auto &a = b[k];
                auto *t = p + k * Stride;
                const bool active = t[On] > .5f;
                const int shape = int(t[Type]);
                const bool init = first || (!a.mix && !a.listen);
                if (init && !active) {
                    a.dynamic = 0;
                    continue;
                }
                if (init) {
                    a = Band{};
                    a.freq = t[Hz];
                    a.q = t[Q];
                    a.gain = t[Gain];
                    a.shape = shape;
                    a.mix = first ? 1 : 0;
                    a.listen = first && solo == k + 1 ? 1 : 0;
                }
                // Fade to dry before replacing a topology. Never interpolate poles.
                if (shape != a.shape && a.mix < .0001) {
                    a.shape = shape;
                    a.filter[0] = a.filter[1] = SVF{};
                    a.c = design(shape, a.freq / rate, a.gain, a.q);
                }
                glide(a.mix, active && shape == a.shape ? 1 : 0, smooth);
                glide(a.listen, active && solo == k + 1 ? 1 : 0, smooth);
                const bool moving = init || a.freq != t[Hz] || a.q != t[Q];
                if (moving) {
                    // Bound relative motion when jumping from bass to treble.
                    glide(a.freq, std::min(double(t[Hz]), a.freq * 3), smooth);
                    glide(a.q, t[Q], smooth);
                    a.bp = Design::get2BandPass(a.freq / rate, a.q);
                }
                double level = 0;
                for (int j = 0; j < channels; ++j) {
                    double y = a.det[j].tick(dry[j], a.bp);
                    level = std::max(level, std::abs(y));
                    audition[j] += y * a.listen;
                }
                soloMix += a.listen;
                glide(a.env, level, level > a.env ? attack : release);
                const double target = a.shape < 3 && t[Range] != 0
                                          ? t[Range] * std::clamp((db(a.env) - t[Threshold]) / 12., 0., 1.)
                                          : 0.;
                glide(a.dynamic, target, smooth);
                reduction = std::max(reduction, -a.dynamic * a.mix);
                double g = std::clamp(t[Gain] + a.dynamic, -30., 24.);
                if (moving || g != a.gain) {
                    glide(a.gain, g, smooth);
                    a.c = design(a.shape, a.freq / rate, a.gain, a.q);
                }
                for (int j = 0; j < channels; ++j) {
                    const double y = a.filter[j].tick(x[j], a.c);
                    x[j] += a.mix * (y - x[j]);
                }
            }
            for (int j = 0; j < channels; ++j) {
                const double y = x[j] * (1 - std::min(1., soloMix)) + audition[j];
                if (effectMix > 0) {
                    const double processed = std::clamp(y, -64., 64.);
                    audio[j][i] = float(effectMix == 1 ? processed : (1 - effectMix) * dry[j] + effectMix * processed);
                }
                out = std::max(out, std::abs(double(audio[j][i])));
            }
            first = false;
        }
        meters[0] = db(peak);
        meters[1] = db(out);
        meters[2] = bypass ? 0 : float(reduction);
        for (int i = 0; i < Bands; ++i)
            meters[CT_METERS + i] = bypass ? 0 : float(b[i].dynamic * b[i].mix);
    }
};
} // namespace
void *ct_eq_create() {
    return new (std::nothrow) Engine;
}
int ct_eq_prepare(void *h, double r, int n, int ch) {
    if (!h || !(r >= 44100 && r <= 192000) || n < 1 || ch < 1 || ch > 2)
        return 0;
    auto &e = *static_cast<Engine *>(h);
    e.rate = r;
    e.channels = ch;
    e.smooth = 1 - std::exp(-1 / (.004 * r));
    e.attack = 1 - std::exp(-1 / (.003 * r));
    e.release = 1 - std::exp(-1 / (.1 * r));
    e.clear();
    return 1;
}
void ct_eq_set_param(void *h, int i, float v) {
    if (!h || i < 0 || i > Bypass || !std::isfinite(v))
        return;
    const auto &a = table[i];
    static_cast<Engine *>(h)->params[i] =
        std::clamp(a.step == 1 ? std::round(v) : v, a.min_value, a.max_value);
}
void ct_eq_process(void *h, float **x, int n) {
    auto *e = static_cast<Engine *>(h);
    if (e && e->channels && x && x[0] && (e->channels == 1 || x[1]) && n > 0)
        e->run(x, n);
}
int ct_eq_latency(void *) {
    return 0;
}
void ct_eq_reset(void *h) {
    if (h)
        static_cast<Engine *>(h)->clear();
}
void ct_eq_destroy(void *h) {
    delete static_cast<Engine *>(h);
}
const ct_param *ct_eq_params(int *n) {
    if (n)
        *n = Bypass + 1;
    return table;
}
float ct_eq_meter(void *h, int i) {
    return h && i >= 0 && i < CT_METERS + Bands ? static_cast<Engine *>(h)->meters[i].load() : -120.f;
}
