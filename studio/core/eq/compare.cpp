// SPDX-License-Identifier: AGPL-3.0-only
#include "ct.h"
#include <ivantsov_svf_coeff.hpp>
#include <algorithm>
#include <iostream>
#include <cmath>
#include <vector>
using Design = zldsp::filter::IvantsovSVFCoeff;
template <size_t N> struct IIR {
    std::array<double, 5> coeffs_[N];
};
struct Reference : IIR<1> {
    double s1s_[1]{}, s2s_[1]{};
    double tick(double sample) {
        constexpr int order = 2;
        constexpr size_t channel = 0, kFilterSize = 1;
#include "sample.inc"
    }
};
int main() {
    void *h = ct_eq_create();
    float worst = 0;
    int cases = 0;
    for (double rate : {44100., 48000., 96000., 192000.})
        for (float f : {20.f, 110.f, 1000.f, 7600.f, 20000.f})
            for (float q : {.25f, 1.f, 12.f})
                for (float db : {-18.f, 6.f, 18.f})
                    for (int kind = 0; kind < 5; ++kind) {
                        Reference ref;
                        auto w = f / rate;
                        ref.coeffs_[0] = kind == 0   ? Design::get2Peak(w, db, q)
                                         : kind == 1 ? Design::get2LowShelf(w, db, q)
                                         : kind == 2 ? Design::get2HighShelf(w, db, q)
                                         : kind == 3 ? Design::get2HighPass(w, q)
                                                     : Design::get2LowPass(w, q);
                        ct_eq_set_param(h, 0, 1);
                        ct_eq_set_param(h, 1, f);
                        ct_eq_set_param(h, 2, db);
                        ct_eq_set_param(h, 3, q);
                        ct_eq_set_param(h, 6, float(kind));
                        if (!ct_eq_prepare(h, rate, 2048, 1))
                            return 2;
                        std::vector<float> buf(2048);
                        buf[0] = .125f;
                        auto *ptr = buf.data();
                        ct_eq_process(h, &ptr, int(buf.size()));
                        for (int i = 0; i < int(buf.size()); ++i) {
                            float delta = buf[i] - float(ref.tick(i == 0 ? .125 : 0.));
                            if (!std::isfinite(delta))
                                return 3;
                            worst = std::max(worst, std::abs(delta));
                        }
                        ++cases;
                    }
    ct_eq_destroy(h);
    std::cout << cases << " ZL impulse cases, sample max abs error " << worst << std::endl;
    return worst > 1.e-6;
}
