// SPDX-License-Identifier: AGPL-3.0-only
#pragma once
#include "ct.h"
#include <algorithm>
#include <array>
#include <atomic>
#include <cmath>
#include <vector>
#include <new>
namespace ct {
constexpr double pi=3.141592653589793;
inline double db(double x){return 20*std::log10(std::max(1e-6,x));}
inline double amp(double d){return std::exp(d*0.11512925464970229);}
inline double sq(double x){return x*x;}
inline double coef(double sr,double ms){return -std::expm1(-1000/(sr*ms));}
inline void follow(double& v,double target,double k){v+=k*(target-v);}
inline double safe(float x){return std::isfinite(x)?std::clamp(double(x),-1e8,1e8):0.;}
constexpr ct_param bypass={"bypass","旁通","",0,1,0,1,-1};
struct Base {
    double sr=0,gr=0,lufs=-120,tp=0;
    int ch=0,delay=0;
    float original[2]{};
    bool dry=false;
    void prime(const double*){}
    void post(const float*){}
};
template<class D,int N> struct Instance {
    D d;
    std::atomic<float> values[N], meters[CT_METERS];
    double sm[N]{},smooth=0;
    bool ready=false,started=false;
    int fade=1,dryFrames=0;
    Instance(){
        for(int i=0;i<N;++i)values[i]=D::table[i].default_value;
        clearMeters();
    }
    void clearMeters(){for(int i=0;i<CT_METERS;++i)meters[i]=i==CT_REDUCTION_DB?0.f:-120.f;}
    void reset(){
        clearMeters();started=false;
        for(int i=0;i<N;++i) sm[i]=values[i].load();
        if(ready){d.reset();d.prime(sm);d.gr=0;d.tp=0;d.lufs=-120;}
    }
    int prepare(double rate,int block,int channels){
        ready=false;
        if(!(rate>=32000 && rate<=384000) || block<1 || channels<1 || channels>2)return 0;
        d.sr=rate; d.ch=channels;
        smooth=coef(rate,8);
        fade=int(std::ceil(rate*.005));
        try{ d.init(); ready=true; reset(); }catch(...){ ready=false; }
        return ready;
    }
    void set(int i,float v){
        if(i<0||i>=N||!std::isfinite(v))return;
        auto& p=D::table[i];
        values[i]=std::clamp(v,p.min_value,p.max_value);
    }
    void process(float** audio,const float* const* side,int n){
        if(!ready||n<=0||!audio||!audio[0]||(d.ch==2&&!audio[1]))return;
        double target[N],in=0,out=0,reduction=0;
        for(int i=0;i<N;++i)target[i]=values[i].load(std::memory_order_relaxed);
        d.dry=target[N-1]>=.5;
        if(!started){dryFrames=d.dry?fade:0;started=true;}
        d.tp=0;
        for(int j=0;j<n;++j){
            double x[2]{},key[2]{},y[2]{};
            float result[2]{};
            for(int c=0;c<d.ch;++c){
                x[c]=safe(audio[c][j]);
                key[c]=side&&side[c]?safe(side[c][j]):x[c];
                in=std::max(in,std::abs(x[c]));
            }
            for(int i=0;i<N-1;++i)follow(sm[i],target[i],smooth);
            for(int c=0;c<d.ch;++c)d.original[c]=audio[c][j];
            d.step(x,key,y,sm);
            // Advance from the current position on reversal. The dry path
            // uses the same delay and is bit-exact at the end of the fade.
            dryFrames=std::clamp(dryFrames+(d.dry?1:-1),0,fade);
            const double u=double(dryFrames)/fade, mix=u*u*(3-2*u);
            for(int c=0;c<d.ch;++c){
                const double wet=std::isfinite(y[c])?y[c]:0.;
                if(dryFrames==fade)audio[c][j]=d.original[c];
                else audio[c][j]=float(wet+mix*(safe(d.original[c])-wet));
                result[c]=audio[c][j];
                out=std::max(out,std::abs(safe(result[c])));
            }
            d.post(result);
            reduction=std::max(reduction,d.gr*(1-mix));
        }
        meters[0]=float(db(in));meters[1]=float(db(out));meters[2]=float(reduction);
        meters[3]=float(d.lufs);meters[4]=float(db(d.tp));
    }
};
}
#define CT_INSTANCE(t,D) \
using Engine=ct::Instance<D,int(std::size(D::table))>; \
void* ct_##t##_create(){return new(std::nothrow) Engine;} \
int ct_##t##_prepare(void* h,double r,int b,int c){return h?static_cast<Engine*>(h)->prepare(r,b,c):0;} \
void ct_##t##_set_param(void* h,int i,float v){if(h)static_cast<Engine*>(h)->set(i,v);} \
void ct_##t##_process(void* h,float** a,int n){if(h)static_cast<Engine*>(h)->process(a,nullptr,n);} \
int ct_##t##_latency(void* h){return h?static_cast<Engine*>(h)->d.delay:0;} \
void ct_##t##_reset(void* h){if(h)static_cast<Engine*>(h)->reset();} \
void ct_##t##_destroy(void* h){delete static_cast<Engine*>(h);} \
const ct_param* ct_##t##_params(int* n){if(n)*n=int(std::size(D::table));return D::table;} \
float ct_##t##_meter(void* h,int i){return h&&i>=0&&i<CT_METERS?static_cast<Engine*>(h)->meters[i].load():0.f;}
#define CT_SIDE(t) \
void ct_##t##_process_sc(void* h,float** a,const float* const* s,int n){if(h)static_cast<Engine*>(h)->process(a,s,n);}
