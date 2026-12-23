// SPDX-License-Identifier: AGPL-3.0-only
#include "ct.h"
#include <algorithm>
#include <array>
#include <atomic>
#include <cmath>
#include <new>
#include <vector>

namespace {
constexpr ct_param params[]={
    {"repair","修復量","%",0,100,100,0.1f,0},
    {"sensitivity","靈敏度","%",0,100,55,0.1f,1},
    {"plosive","噴麥抑制","%",0,100,70,0.1f,0},
    {"listen","只聽移除聲","",0,1,0,.001f,0},
    {"bypass","旁通","",0,1,0,1,-1}
};
constexpr int count=sizeof(params)/sizeof(*params);
static_assert(std::atomic<float>::is_always_lock_free);
float db(float level) { return 20.f*std::log10(std::max(1e-6f,level)); }
struct Engine {
    std::atomic<float> target[count], meter[3];
    double value[count]{}, step=0;
    int channels=0, delay=0;
    bool first=true;

    Engine() {
        for(int i=0;i<count;++i) target[i]=params[i].default_value;
        clearMeters();
    }
    void clearMeters() { meter[0]=-120; meter[1]=-120; meter[2]=0; }
    void smooth(const double* settings) {
        for(int i=0;i<count;++i) {
            double change=settings[i]-value[i];
            double limit=step*params[i].max_value;
            value[i]+=first?change:std::clamp(change,-limit,limit);
        }
        first=false;
    }
    // 以 Audacity ClickRemovalBase 的短窗對背景能量比為起點。
    // 在二階差分上找尖峰，檢查兩側是否仍有摩擦聲，再修補原訊號。
    struct Sample {
        float dry=0, repaired=0;
        double edge=0, low[4]{};
    };
    struct Lane {
        std::vector<Sample> ring;
        double sums[4]{}, bass=0, power=0, ahead=0;
        int skip=0;
    } lanes[2];
    int mask=0,pos=0,stride=0,radius=0,win=0,phase=0,order=0,context=0;
    double envelope=0, attack=0, release=0, pop=0;

    void prepare(double sr,int ch) {
        channels=ch;
        win=2*int(std::round(.003*sr))+1;
        delay=2*(win-1); // 四段奇數長度移動平均的群延遲
        stride=std::max(2,int(sr*.00025));
        radius=std::max(5,int(sr*.0007));
        order=std::clamp(int(sr*.00032),6,32);
        context=int(sr*.002);
        int size=1;
        while(size<delay*3) size*=2;
        mask=size-1;
        step=1/(sr*.005);
        envelope=1-std::exp(-1/(sr*.008));
        attack=1-std::exp(-1/(sr*.003));
        release=1-std::exp(-1/(sr*.018));
        for(int c=0;c<ch;++c) lanes[c].ring.resize(size);
        reset();
    }
    void reset() {
        first=true; pos=phase=0; pop=0; clearMeters();
        for(int c=0;c<channels;++c) {
            auto& l=lanes[c];
            std::fill(l.ring.begin(),l.ring.end(),Sample{});
            std::fill_n(l.sums,4,0.);
            l.power=l.bass=l.ahead=0; l.skip=0;
        }
    }

    // 兩側分別以正則化自相關解 Yule-Walker，跨缺口交叉淡化。
    void patch(Lane& l,int left,int right) {
        auto at=[&](int i)->Sample& { return l.ring[(pos+i)&mask]; };
        for(int dir : {1,-1}) {
            const int anchor=dir==1?left-1:right+1;
            auto past=[&](int i){ return double(at(anchor-i*dir).dry); };
            double r[33]{},a[33]{},b[33]{},history[32]{},peak=0;
            for(int i=0;i<context;++i) {
                double x=past(i);
                peak=std::max(peak,std::abs(x));
                for(int j=0;j<=std::min(order,context-i-1);++j) r[j]+=x*past(i+j);
            }
            double error=r[0]*1.0001+1e-18;
            for(int k=1;k<=order;++k) {
                double residual=r[k];
                for(int j=1;j<k;++j) residual-=a[j]*r[k-j];
                double u=std::clamp(residual/error,-.999,.999);
                for(int j=1;j<k;++j) b[j]=a[j]-u*a[k-j];
                std::copy_n(b+1,k-1,a+1);
                a[k]=u; error*=1-u*u;
                history[k-1]=past(k-1);
            }
            int length=right-left+1;
            for(int j=1;j<=length;++j) {
                double y=0;
                for(int k=order-1;k>=0;--k) {
                    y+=a[k+1]*history[k];
                    if(k) history[k]=history[k-1];
                }
                history[0]=std::clamp(y,-peak,peak);
                auto& s=at(anchor+dir*j);
                double t=double(j)/(length+1);
                double weighted=history[0]*(1-t*t*(3-2*t));
                s.repaired=float(weighted+(dir<0?s.repaired:0));
            }
        }
    }

    void detect(Lane& l) {
        auto edge=[&](int i) { return l.ring[(pos+i)&mask].edge; };
        int start=-6*radius;
        double high=0;
        int hot=start;
        for(int j=start;j<start+stride;++j)
            if(edge(j)>high) { high=edge(j); hot=j; }
        // 靈敏度同時控制絕對底限，避免放大休止段的量化噪聲。
        double noise=.018*std::pow(.2,.01*value[1]);
        if(high<noise*noise || hot<l.skip) return;
        double before=0,after=0,nearPeak=0;
        for(int j=radius;j<4*radius;++j) {
            double a=edge(hot-j),b=edge(hot+j);
            before+=a; after+=b;
            nearPeak=std::max({nearPeak,a,b});
        }
        double floor=std::max(before,after)/(3*radius)+1e-12;
        double threshold=17.-value[1]*.105;
        if(high<floor*threshold*threshold || high<nearPeak*2.5) return;
        // 避免將同一事件分割多次。持續超出背景的高頻起音整段放行。
        double limit=std::max(12*floor,high*.0003);
        int left=hot,right=hot,hits=0;
        for(int j=hot-radius+1;j<hot+radius;++j) {
            if(edge(j)>high) return;
            if(edge(j)>limit) { left=std::min(left,j); right=j; ++hits; }
        }
        // 單一電平台階只有成對的反向邊緣，沒有回返，保留起音。
        if(hits<3 || right-left>=radius || hits>radius*.8+3) return;
        // 最短脈衝的二階差分中央峰應在兩個側峰之間。
        // 若峰值落在缺口邊界，通常是音符本身的斜率變化。
        if(hits==3 && (hot==left || hot==right)) return;
        patch(l,left-1,right+1);
        l.skip=hot+radius;
    }

    void process(float** data,int n) {
        double settings[count];
        for(int i=0;i<count;++i) settings[i]=target[i].load();
        float in=0,out=0,reduction=0;
        for(int i=0;i<n;++i) {
            smooth(settings);
            double bass=0,power=0;
            for(int c=0;c<channels;++c) {
                auto& l=lanes[c];
                auto prev=[&](int k)->Sample& {return l.ring[(pos-k)&mask];};
                auto& s=prev(0);
                float x=data[c][i];
                s.dry=std::isfinite(x)?x:0.f;
                in=std::max(in,std::abs(s.dry));
                s.repaired=std::clamp(s.dry,-64.f,64.f);
                double v=s.repaired;
                auto clipped=[&](int k){return double(std::clamp(prev(k).dry,-64.f,64.f));};
                double d=v-2*clipped(1)+clipped(2);
                prev(1).edge=d*d;
                double old=clipped(win);
                for(int k=0;k<4;++k) {
                    l.sums[k]+=v-old;
                    old=prev(win).low[k];
                    v=s.low[k]=l.sums[k]/win;
                }
                double y=prev(delay).repaired;
                // 對稱低通會在起音之前出現能量。預看同窗的全頻能量，
                // 避免把音符開頭的低通暫態判成噴麥。
                double future=clipped(delay-win);
                l.ahead+=envelope*(future*future-l.ahead);
                l.power+=envelope*(y*y-l.power);
                l.bass+=envelope*(v*v-l.bass);
                bass+=l.bass; power+=std::max(l.power,l.ahead);
                l.skip=std::max(-delay,l.skip-1);
                if(!phase) detect(l);
            }
            double strength=std::clamp((bass/(power+1e-9)-.18)*3.,0.,1.)*
                            std::clamp((bass/channels-4e-6)/1.2e-5,0.,1.);
            pop+=(strength>pop?attack:release)*(strength-pop);
            for(int c=0;c<channels;++c) {
                auto& l=lanes[c];
                const auto& s=l.ring[(pos-delay)&mask];
                double dry=std::clamp(s.dry,-64.f,64.f);
                double removed=(dry-s.repaired)*value[0]*.01+
                    l.ring[pos].low[3]*pop*value[2]*.01;
                double y=dry-removed;
                double mix=y+value[3]*(removed-y);
                float sample=value[4]>=1?s.dry:float(mix+value[4]*(dry-mix));
                data[c][i]=sample;
                out=std::max(out,std::abs(sample));
                if(std::abs(dry)>1e-5) reduction=std::max(reduction,
                    float((1-value[4])*std::clamp(db(float(std::abs(dry)))-db(float(std::abs(y))),0.f,60.f)));
            }
            pos=(pos+1)&mask;
            if(++phase==stride) phase=0;
        }
        meter[0]=db(in); meter[1]=db(out); meter[2]=reduction;
    }
};
} // namespace
void* ct_click_create() { return new(std::nothrow) Engine; }
void ct_click_destroy(void* h) { delete static_cast<Engine*>(h); }
const ct_param* ct_click_params(int* n) { if(n) *n=count; return params; }
int ct_click_prepare(void* h,double sr,int block,int ch) {
    if(!h || !(sr>=8000 && sr<=384000) || block<=0 || ch<1 || ch>2) return 0;
    auto& e=*static_cast<Engine*>(h);
    try { e.prepare(sr,ch); return 1; }
    catch(...) { e.channels=0; e.delay=0; return 0; }
}
void ct_click_set_param(void* h,int i,float v) {
    if(!h || i<0 || i>=count || !std::isfinite(v)) return;
    auto& p=params[i];
    static_cast<Engine*>(h)->target[i]=p.step==1 ? float(v>=.5f) : std::clamp(v,p.min_value,p.max_value);
}
void ct_click_process(void* h,float** data,int n) {
    if(!h || !data || n<=0) return;
    auto& e=*static_cast<Engine*>(h);
    if(!e.channels || !data[0] || (e.channels==2 && !data[1])) return;
    e.process(data,n);
}
int ct_click_latency(void* h) { return h?static_cast<Engine*>(h)->delay:0; }
void ct_click_reset(void* h) {
    if(h && static_cast<Engine*>(h)->channels) static_cast<Engine*>(h)->reset();
}
float ct_click_meter(void* h,int i) {
    return h && i>=0 && i<3 ? static_cast<Engine*>(h)->meter[i].load() : -120;
}
