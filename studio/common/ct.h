// SPDX-License-Identifier: AGPL-3.0-only
#pragma once
#ifdef __cplusplus
#define CT_C extern "C"
#else
#define CT_C extern
#endif
#if defined(_WIN32) && defined(CT_EXPORT)
#define CT_API CT_C __declspec(dllexport)
#else
#define CT_API CT_C
#endif
typedef struct ct_param {
    const char *id, *name, *unit;
    float min_value, max_value, default_value, step;
    int advanced; /* 0 knob, 1 advanced knob, 2 fader, 3 advanced fader, -1 bypass */
} ct_param;
enum { CT_INPUT_DB, CT_OUTPUT_DB, CT_REDUCTION_DB, CT_LUFS, CT_TRUE_PEAK_DB, CT_METERS };
#define CT_DECLARE(t) \
CT_API void* ct_##t##_create(void); \
CT_API int ct_##t##_prepare(void*, double rate, int block, int channels); \
CT_API void ct_##t##_set_param(void*, int index, float value); \
CT_API void ct_##t##_process(void*, float** audio, int frames); \
CT_API int ct_##t##_latency(void*); \
CT_API void ct_##t##_reset(void*); \
CT_API void ct_##t##_destroy(void*); \
CT_API const ct_param* ct_##t##_params(int* count); \
CT_API float ct_##t##_meter(void*, int index)
#define CT_DECLARE_SC(t) CT_API void ct_##t##_process_sc(void*, float** audio, const float* const* sidechain, int frames)
CT_DECLARE_SC(glue);
CT_DECLARE_SC(ess);
CT_DECLARE_SC(push);
CT_DECLARE(ess);
CT_DECLARE(ride);
CT_DECLARE(glue);
CT_DECLARE(push);
CT_DECLARE(click);
CT_DECLARE(room);
CT_DECLARE(eq);
CT_DECLARE(space);
CT_DECLARE(magnet);
