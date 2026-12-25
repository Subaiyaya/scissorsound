// SPDX-License-Identifier: AGPL-3.0-only
// 原生對照組：render 工具 取樣率 聲道 區塊 輸入 輸出 [編號=值] [@編號=值，中途才套用]
#include "ct.h"
#include <algorithm>
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <vector>
struct Api {
    const char *id;
    void *(*create)();
    int (*prepare)(void *, double, int, int);
    void (*set)(void *, int, float);
    void (*process)(void *, float **, int);
    int (*latency)(void *);
    void (*destroy)(void *);
    const ct_param *(*params)(int *);
};
#define API(t) {#t, ct_##t##_create, ct_##t##_prepare, ct_##t##_set_param, ct_##t##_process, ct_##t##_latency, ct_##t##_destroy, ct_##t##_params}
const Api all[] = {API(push), API(eq), API(glue), API(ess), API(ride), API(click), API(room), API(space), API(magnet)};
int main(int argc, char **argv) {
    if (argc < 7) return 2;
    const Api *a = nullptr;
    for (auto &x : all)
        if (!std::strcmp(x.id, argv[1])) a = &x;
    if (!a) return 2;
    const double rate = std::atof(argv[2]);
    const int ch = std::atoi(argv[3]), block = std::atoi(argv[4]);
    FILE *f = std::fopen(argv[5], "rb");
    if (!f) return 3;
    std::fseek(f, 0, SEEK_END);
    std::vector<float> x(size_t(std::ftell(f)) / 4);
    std::rewind(f);
    if (std::fread(x.data(), 4, x.size(), f) != x.size()) return 3;
    std::fclose(f);
    const int frames = int(x.size() / ch);
    void *h = a->create();
    const auto apply = [&](bool mid) {
        for (int i = 7; i < argc; ++i) {
            const char *s = argv[i];
            if ((*s == '@') != mid) continue;
            s += mid;
            a->set(h, std::atoi(s), std::strtof(std::strchr(s, '=') + 1, nullptr));
        }
    };
    apply(false);
    if (!h || !a->prepare(h, rate, block, ch)) return 4;
    const int half = frames / 2 / block * block;
    const auto start = std::chrono::steady_clock::now();
    for (int i = 0; i < frames; i += block) {
        if (i == half) apply(true);
        float *p[2] = {x.data() + i, x.data() + (ch == 2 ? frames : 0) + i};
        a->process(h, p, std::min(block, frames - i));
    }
    const double ms = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - start).count();
    std::printf("{\"ms\":%.3f,\"latency\":%d,\"params\":[", ms, a->latency(h));
    int n = 0;
    const ct_param *t = a->params(&n);
    for (int i = 0; i < n; ++i)
        std::printf("%s[\"%s\",%.9g,%.9g,%.9g,%.9g,%d]", i ? "," : "", t[i].id, t[i].min_value, t[i].max_value, t[i].default_value, t[i].step, t[i].advanced);
    std::puts("]}");
    a->destroy(h);
    f = std::fopen(argv[6], "wb");
    if (!f || std::fwrite(x.data(), 4, x.size(), f) != x.size()) return 5;
    return std::fclose(f) ? 5 : 0;
}
