// SPDX-License-Identifier: AGPL-3.0-only
#pragma once
#include <stdint.h>
#ifdef __cplusplus
extern "C" {
#endif
#define PT_ABI 2
typedef struct PTCore PTCore;
typedef struct {
    uint32_t size;
    int32_t begin,end; /* 5 ms frames, end exclusive */
    float center,target,flat,vibrato,drift,strength,speed,transition;
    int32_t left,right; /* output frame bounds */
} PTNote;
enum { PT_OK, PT_INVALID, PT_MEMORY, PT_LIMIT, PT_NO_VOICE, PT_TIME };
PTCore* pt_create(uint32_t abi);
void pt_destroy(PTCore*);
int pt_prepare(PTCore*,int32_t rate);
void pt_reset(PTCore*);
int32_t pt_latency(const PTCore*);
int pt_analyze(PTCore*,const float* input,int32_t samples);
int pt_cached(PTCore*,const float*,int,const float*,int);
int32_t pt_frames(const PTCore*);
const float* pt_f0(const PTCore*);
const float* pt_curve(const PTCore*);
int32_t pt_count(const PTCore*);
const PTNote* pt_notes(const PTCore*);
int pt_render_v3(PTCore*,const PTNote*,int32_t count);
int pt_render(PTCore*,const PTNote*,int32_t count);
int pt_process(const PTCore*,int64_t offset,float* output,int32_t samples);
int32_t pt_detect_key(const PTNote*,int32_t count);
float pt_snap(float midi,int32_t key,int32_t scale);
#ifdef __cplusplus
}
#endif
