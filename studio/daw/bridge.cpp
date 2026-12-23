// SPDX-License-Identifier: AGPL-3.0-only
#include "ct.h"
CT_DECLARE(test);
using side_fn=decltype(&ct_glue_process_sc);
struct API {
 decltype(&ct_test_create) create;
 decltype(&ct_test_prepare) prepare;
 decltype(&ct_test_set_param) set;
 decltype(&ct_test_process) process;
 decltype(&ct_test_latency) latency;
 decltype(&ct_test_reset) reset;
 decltype(&ct_test_destroy) destroy;
 decltype(&ct_test_params) params;
 decltype(&ct_test_meter) meter;
 side_fn side;
};
#define CT_SLOT(t,sc) {ct_##t##_create,ct_##t##_prepare,ct_##t##_set_param,ct_##t##_process,ct_##t##_latency,ct_##t##_reset,ct_##t##_destroy,ct_##t##_params,ct_##t##_meter,sc}
static const API table[]={
 CT_SLOT(test,nullptr),CT_SLOT(ess,ct_ess_process_sc),CT_SLOT(ride,nullptr),
 CT_SLOT(glue,ct_glue_process_sc),CT_SLOT(push,ct_push_process_sc),
 CT_SLOT(click,nullptr),CT_SLOT(room,nullptr),CT_SLOT(eq,nullptr),CT_SLOT(space,nullptr),CT_SLOT(magnet,nullptr)
};
extern "C" const API* cook_api(unsigned id){return id<sizeof(table)/sizeof(API)?&table[id]:nullptr;}
