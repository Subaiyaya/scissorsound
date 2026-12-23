// SPDX-License-Identifier: AGPL-3.0-only
#pragma once
#include "ivantsov_svf_coeff.hpp"
namespace barber {
using Design = zldsp::filter::IvantsovSVFCoeff;
using Coeff = std::array<double, 5>;
enum { On, Hz, Gain, Q, Range, Threshold, Type, Stride };
constexpr int Bands = 8, Solo = Bands * Stride, Bypass = Solo + 1;
inline Coeff design(int kind, double f, double db, double q) {
    switch (kind) {
    case 1:
        return Design::get2LowShelf(f, db, q);
    case 2:
        return Design::get2HighShelf(f, db, q);
    case 3:
        return Design::get2HighPass(f, q);
    case 4:
        return Design::get2LowPass(f, q);
    default:
        return Design::get2Peak(f, db, q);
    }
}
// ZLEqualizer svf.hpp, Copyright (C) 2026 - zsliu98; fixed two-channel storage.
struct SVF {
    double s1 = 0, s2 = 0;
    double tick(double sample, const Coeff &c) noexcept {
        const auto theta_half = c[1] * (sample - s1 - c[2] * s2);
        const auto output = c[0] * theta_half + c[3] * s2 + c[4] * s1;
        s1 += theta_half;
        s2 = -s2 - c[2] * theta_half;
        return output;
    }
};
} // namespace barber
