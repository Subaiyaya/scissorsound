// SPDX-License-Identifier: AGPL-3.0-only
#include "../common/ct.h"
#include <cmath>
#include <new>
#include <atomic>
CT_DECLARE(test);
struct Gain {std::atomic<float> gain{1},in{0},out{0},bypass{0};};
void* ct_test_create(){return new(std::nothrow) Gain;}
int ct_test_prepare(void* p,double rate,int block,int channels){return p && rate>0 && block>0 && channels==2;}
void ct_test_set_param(void* p,int id,float db){auto& g=*static_cast<Gain*>(p);if(!id) g.gain=std::pow(10.f,db/20);else if(id==1) g.bypass=db;}
void ct_test_process(void* p,float** a,int frames){
 auto& g=*static_cast<Gain*>(p);
 float peak=0;const float amount=g.bypass.load()>=0.5f?1.f:g.gain.load();
 for(int c=0;c<2;c++)for(int i=0;i<frames;i++){
  if(std::abs(a[c][i])>peak)peak=std::abs(a[c][i]);
  a[c][i]*=amount;
 }
 g.in=peak;g.out=amount*peak;
}
int ct_test_latency(void*){return 0;}
void ct_test_reset(void* p){auto& g=*static_cast<Gain*>(p);g.in=0;g.out=0;}
void ct_test_destroy(void* p){delete static_cast<Gain*>(p);}
const ct_param* ct_test_params(int* count){
 static const ct_param db[]={{"gain","增益","dB",-18,6,0,1,0},{"bypass","旁通","",0,1,0,1,-1}};
 *count=2;return db;
}
float ct_test_meter(void* p,int id){auto& g=*static_cast<Gain*>(p);
 return id<2?20.f*std::log10(std::fmax(1e-6f,id?g.out.load():g.in.load())):id==2?0.f:-120.f;
}
