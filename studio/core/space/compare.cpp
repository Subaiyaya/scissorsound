// SPDX-License-Identifier: AGPL-3.0-only
#define _USE_MATH_DEFINES
#include "ct.h"
#include <cmath>
#include <cstring>
#include <algorithm>
#include <memory>
#include <iostream>
#include <vector>
#include <DelayLine.h>
using Buffer = std::vector<float>;
static Buffer upstream(int block) {
    auto l = std::make_unique<Cloudseed::DelayLine>();
    l->SetSamplerate(48000);
    l->SetDelay(2400);
    l->SetFeedback(.65f);
    l->LowShelfEnabled = l->HighShelfEnabled = l->CutoffEnabled = l->DiffuserEnabled = false;
    l->TapPostDiffuser = true;
    l->ClearBuffers();
    Buffer buf(48000), y(buf.size());
    buf[0] = 1;
    for (int i = 0; i < int(buf.size()); i += block)
        l->Process(&buf[i], &y[i], std::min(block, int(buf.size()) - i));
    return y;
}
static Buffer plugin(int block) {
    auto *h = ct_space_create();
    ct_space_set_param(h, 2, 100);
    if (!ct_space_prepare(h, 48000, block, 1))
        throw 1;
    Buffer buf(48000);
    buf[0] = 1;
    for (int i = 0; i < int(buf.size()); i += block) {
        float *ptr = &buf[i];
        ct_space_process(h, &ptr, std::min(block, int(buf.size()) - i));
    }
    ct_space_destroy(h);
    return buf;
}
static double difference(const Buffer &a, const Buffer &b) {
    double diff = 0, energy = 0;
    for (int i = 0; i < int(a.size()); ++i) {
        diff += std::pow(a[i] - b[i], 2);
        energy += a[i] * a[i];
    }
    return std::sqrt(diff / energy);
}
int main() {
    auto small = upstream(16), large = upstream(1024);
    auto gap = difference(small, large), ours = difference(plugin(16), plugin(1024));
    std::cout << "16 vs 1024 relative L2 change, upstream DelayLine " << gap << ", Space wet " << ours
              << "; first feedback indices "
              << (std::find_if(small.begin() + 2401, small.end(), [](float x) { return x != 0; }) -
                  small.begin())
              << " / "
              << (std::find_if(large.begin() + 2401, large.end(), [](float x) { return x != 0; }) -
                  large.begin())
              << std::endl;
    return !(gap > 0 && ours == 0);
}
