// SPDX-License-Identifier: AGPL-3.0-only
#include "ct.h"
#include <algorithm>
#include <array>
#include <atomic>
#include <cmath>
#include <complex>
#include <new>
#include <vector>

namespace {
constexpr ct_param params[]={
    {"amount","去回音（48 kHz 延遲 21.33 ms）","%",0,100,70,0.1f,0},
    {"protect","人聲保護","%",0,100,80,0.1f,1},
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
    using Complex=std::complex<double>;
    static constexpr int taps=10, gap=4, depth=taps+gap;
    struct Band {
        Complex history[2][depth]{}, w[taps]{};
        Complex inverse[taps][taps]{}, correction{};
        double late=0, gain=1;
        Band() { for(int i=0;i<taps;++i) inverse[i][i]=.5; }
    };
    struct Lane {
        std::vector<float> dry;
        std::vector<double> ola;
        std::vector<Complex> bins, synth;
    } lanes[2];
    std::vector<double> window, outputWindow, mask;
    std::vector<int> reversed;
    std::vector<Complex> roots;
    std::vector<Band> bands;
    int hop=0,pos=0,history=0,airBin=0;
    double decay=0, broadbandPeak=0, tail=0;

    double recent[8]{},shortRoom=0,framePower=0,air=0,keep=0,protect=0;
    int cursor=0,levels=0,quantum=0,limit=0;

    void prepare(double sr,int ch) {
        channels=ch;
        delay=256;
        while(delay<sr*.018) delay*=2;
        hop=delay/4;
        levels=0;
        for(int i=delay;i>1;i>>=1) ++levels;
        quantum=std::min(4,hop/32);
        airBin=int(1800*delay/sr);
        // 頻率超過 20 kHz 時不做矩陣運算，保留該頻帶原訊號。
        limit=std::min(delay/2+1,int(20000.*delay/sr)+1);
        step=1/(sr*.01);
        decay=std::exp(-std::log(1e6)*hop/(sr*.72));
        window.resize(delay); reversed.resize(delay);
        roots.resize(delay/2);
        bands.resize(delay/2+1); mask.resize(bands.size());
        constexpr double pi=3.141592653589793;
        for(int i=0;i<delay;++i) {
            window[i]=std::sin(pi*(i+.5)/delay);
            reversed[i]=(reversed[i/2]>>1)+((i&1)?delay/2:0);
            if(i<delay/2) roots[i]=std::polar(1.,-2*pi*i/delay);
        }
        // 保留第一跳排程。其餘三跳以平滑合成窗重疊相加，
        // 逐相位正規化分析與合成窗的乘積總和，延遲維持一個分析窗。
        outputWindow.resize(delay);
        for(int p=0;p<hop;++p) {
            double sum=0;
            for(int i=hop+p;i<delay;i+=hop) {
                double fade=std::sin(.5*pi*std::min(1.,(i-hop+.5)/hop));
                outputWindow[i]=window[i]*fade*fade;
                sum+=window[i]*outputWindow[i];
            }
            for(int i=hop+p;i<delay;i+=hop) outputWindow[i]/=sum*delay;
        }
        for(int c=0;c<ch;++c) {
            auto& l=lanes[c];
            l.dry.resize(delay); l.ola.resize(delay); l.bins.resize(delay); l.synth.resize(delay);
        }
        reset();
    }
    void reset() {
        pos=history=0; broadbandPeak=tail=0; first=true; clearMeters();
        std::fill_n(recent,8,0.);
        // 初次進音先保護，之後依實際下降速度調整。
        cursor=0; shortRoom=.65; framePower=air=keep=protect=0;
        std::fill(mask.begin(),mask.end(),1.);
        std::fill(bands.begin(),bands.end(),Band{});
        for(int c=0;c<channels;++c) {
            auto& l=lanes[c];
            std::fill(l.dry.begin(),l.dry.end(),0.f);
            std::fill(l.ola.begin(),l.ola.end(),0.);
        }
    }
    // 位元反轉在填入資料時完成，分段依序處理蝶形運算。
    void fft(std::vector<Complex>& x,bool inverse,int begin,int end) {
        while(begin<end) {
            int stage=begin/(delay/2);
            int half=1<<stage, stride=delay/(2*half);
            int offset=begin%(delay/2);
            int j=offset&(half-1);
            int i=2*(offset-j);
            int stop=std::min(half,j+end-begin);
            begin+=stop-j;
            for(;j<stop;++j) {
                auto root=roots[j*stride];
                auto a=x[i+j],b=x[i+j+half]*(inverse?std::conj(root):root);
                x[i+j]=a+b; x[i+j+half]=a-b;
            }
        }
    }

    // NARA-WPE 線上遞迴最小平方法。每個頻帶一組共用係數，
    // 用左右聲道的總能量決定保護量，等比例修正，維持聲像。
    double estimate(int k) {
        auto& b=bands[k];
        double now=0,past=0;
        Complex projection{};
        int newest=(history+depth-gap)%depth;
        // 只把分析訊號轉為和差，左右交換時差訊號僅反相。
        // 雙單聲道的差訊號為零，不可把同一觀測重複用來更新。
        Complex observation[2]={lanes[0].bins[k],{}};
        if(channels==2) {
            observation[1]=(observation[0]-lanes[1].bins[k])*.5;
            observation[0]=(observation[0]+lanes[1].bins[k])*.5;
        }
        Complex frames[2][taps];
        double energy[2]{},total=0;
        for(int c=0;c<channels;++c) {
            auto x=observation[c];
            Complex pred{};
            past+=std::norm(b.history[c][newest]);
            for(int j=0;j<taps;++j) {
                auto sample=b.history[c][(newest+depth-j)%depth];
                frames[c][j]=sample;
                energy[c]+=std::norm(sample);
                pred+=std::conj(b.w[j])*sample;
            }
            now+=std::norm(x);
            projection+=pred*std::conj(x);
            total+=energy[c];
            for(int j=1;j<gap;++j) total+=std::norm(b.history[c][(history+depth-j)%depth]);
        }
        // 兩邊先用更新前的係數計算輸出，之後才更新共用的逆共變異矩陣。
        // 第二筆觀測用第一筆更新後的殘差訓練，但每格只套一次遺忘係數。
        double weight=(total+now)/depth+1e-10;
        bool trained=false;
        for(int c=0;c<channels;++c) {
            if(energy[c]<1e-15) continue;
            const auto* buffer=frames[c];
            auto x=observation[c];
            Complex pred{},u[taps]{};
            for(int j=0;j<taps;++j) pred+=std::conj(b.w[j])*buffer[j];
            const double alpha=trained?1.:.999;
            trained=true;
            double denominator=alpha*weight;
            for(int i=0;i<taps;++i) {
                for(int j=0;j<taps;++j) u[i]+=b.inverse[i][j]*buffer[j];
                denominator+=std::real(std::conj(buffer[i])*u[i]);
            }
            if(!(denominator>0)) { b=Band{}; return 1; }
            for(int i=0;i<taps;++i) {
                Complex kalman=u[i]/denominator;
                b.w[i]+=kalman*std::conj(x-pred);
                for(int j=i;j<taps;++j) {
                    Complex v=(b.inverse[i][j]-kalman*std::conj(u[j]))/alpha;
                    b.inverse[i][j]=v; b.inverse[j][i]=std::conj(v);
                }
                double diag=b.inverse[i][i].real();
                if(!(diag>0 && diag<1e6 && std::norm(b.w[i])<100)) { b=Band{}; return 1; }
                b.inverse[i][i]=diag;
            }
        }
        for(int c=0;c<channels;++c) b.history[c][history]=observation[c];
        // 以延後約 21 ms 的頻帶功率估計晚期反射，避免單次峰值長期壓低新音。
        b.late=decay*b.late+(1-decay)*past;
        double ratio=b.late/(now+1e-11);
        double falling=std::max(0.,ratio-.9);
        double attenuation=falling/(falling+1.4+protect*2.5)*.91;
        // 新出現的頻帶可能是較弱的子音或吸氣，避開全頻抑制。
        double onset=now/(now+3*b.late+1e-11);
        attenuation+=(1-attenuation)*tail*.94*(1-.66*protect*onset);
        double goal=1-attenuation;
        b.gain+=(goal>b.gain?.75:.36)*(goal-b.gain);
        // 限制不可信的預測，避免反射抵銷時反而產生尖峰。
        Complex correction=projection/(now+1e-11);
        double magnitude=std::abs(correction);
        // 持續元音和顫音本身也可被預測。預測與輸入越接近，
        // 越需要保留直接聲，僅在尾韻明顯時放寬。
        double voiced=std::clamp((.85-std::abs(1.-correction))*1.8,0.,1.);
        double trust=(1-.12*protect)*(1-protect*voiced*(1-tail));
        b.correction=correction*((1.-.55*protect)*trust/std::max(1.,magnitude*1.2));
        return b.gain;
    }
    void detector() {
        double breath=std::clamp((air/(framePower+1e-11)-.45)*2.8,0.,1.)*protect;
        broadbandPeak=std::max(framePower,broadbandPeak*std::sqrt(decay));
        double fall=std::clamp((broadbandPeak/(framePower+1e-10)-2.2)*.255,0.,1.);
        fall*=1-breath;
        tail+=(fall>tail?.37:.78)*(fall-tail);
        // 約 43 ms 內快速消退是短尾音的線索。只降低直接聲處理，
        // 仍處理已偵測的反射，保護量以慢速釋放避免跳動。
        double ratio=recent[cursor]/(framePower+1e-9);
        recent[cursor]=framePower;
        cursor=(cursor+1)%8;
        double fast=std::clamp((ratio-7.)/13.,0.,1.);
        shortRoom+=(fast>shortRoom?.40:.002)*(fast-shortRoom);
        keep=breath+(1.-breath)*shortRoom*protect*(1.-tail);
    }

    // 每跳分為 32 份。分析 1、FFT 4、偵測 1、預測與更新 20、
    // 遮罩 1、反轉換 4、重疊相加 1。按樣本位置切分，與主機緩衝無關。
    void slice() {
        int t=pos%hop, start=pos-t, unit=hop/32, last=delay/2;
        int stop=t+quantum;
        if(t<unit) {
            if(!t) { framePower=air=0; protect=value[1]*.01; }
            // 在環形緩衝被覆寫之前先讀取，讀取速度是寫入的 128 倍。
            for(int c=0;c<channels;++c) {
                auto& l=lanes[c];
                for(int i=t*128;i<stop*128;++i)
                    l.bins[reversed[i]]=window[i]*std::clamp(l.dry[(start+i)&(delay-1)],-64.f,64.f);
            }
        } else if(t<5*unit || (t>=27*unit && t<31*unit)) {
            bool inverse=t>=27*unit;
            int base=(inverse?27:1)*unit;
            int per=levels*16;
            for(int c=0;c<channels;++c)
                fft(inverse?lanes[c].synth:lanes[c].bins,inverse,(t-base)*per,(stop-base)*per);
        } else if(t<6*unit) {
            int first=(t-5*unit)*64;
            int end=(stop-5*unit)*64+(stop==6*unit);
            for(int k=first;k<end;++k) {
                double e=std::norm(lanes[0].bins[k]);
                if(channels==2) e=.5*(e+std::norm(lanes[1].bins[k]));
                framePower+=e;
                if(k>=airBin) air+=e;
            }
            if(stop==6*unit) detector();
        } else if(t<26*unit) {
            int first=(t-6*unit)*limit/(20*unit);
            int end=(stop-6*unit)*limit/(20*unit);
            for(int k=first;k<end;++k) mask[k]=estimate(k);
            if(stop==26*unit) history=(history+1)%depth;
        } else if(t<27*unit) {
            int first=(t-26*unit)*64;
            int end=(stop-26*unit)*64+(stop==27*unit);
            for(int k=first;k<end;++k) {
                double gain=.5*mask[k]+.25*(mask[std::max(0,k-1)]+mask[std::min(last,k+1)]);
                Complex wet=gain*(1.-bands[k].correction);
                // 接近上限的最後 16 格逐漸混回原音，避免硬切高頻。
                double blend=std::clamp((limit-k)/16.,0.,1.)*(1.-keep);
                Complex factor=1.+blend*(wet-1.);
                for(int c=0;c<channels;++c) {
                    auto& l=lanes[c];
                    auto y=l.bins[k]*factor;
                    l.synth[reversed[k]]=y;
                    if(k && k<last) l.synth[reversed[delay-k]]=std::conj(y);
                }
            }
        } else {
            for(int c=0;c<channels;++c) {
                auto& l=lanes[c];
                for(int i=hop+(t-31*unit)*96;i<hop+(stop-31*unit)*96;++i)
                    l.ola[(start+i)&(delay-1)]+=outputWindow[i]*l.synth[i].real();
            }
        }
    }
    void process(float** data,int n) {
        double settings[count];
        for(int i=0;i<count;++i) settings[i]=target[i].load();
        float in=0,out=0;
        double power=0,wet=0;
        for(int i=0;i<n;++i) {
            smooth(settings);
            if(!(pos&(quantum-1))) slice();
            double mix=value[0]*.01*(1-value[2]);
            for(int c=0;c<channels;++c) {
                auto& l=lanes[c];
                float x=data[c][i];
                float dry=l.dry[pos];
                l.dry[pos]=std::isfinite(x)?x:0.f;
                double safe=std::clamp(dry,-64.f,64.f);
                float y=mix==0?dry:float(safe+mix*(l.ola[pos]-safe));
                l.ola[pos]=0;
                data[c][i]=y;
                in=std::max(in,std::abs(l.dry[pos])); out=std::max(out,std::abs(y));
                power+=safe*safe; wet+=double(y)*y;
            }
            pos=(pos+1)&(delay-1);
        }
        meter[0]=db(in); meter[1]=db(out);
        meter[2]=float(std::clamp(10*std::log10((power+1e-12)/(wet+1e-12)),0.,60.));
    }
};
} // namespace
void* ct_room_create() { return new(std::nothrow) Engine; }
void ct_room_destroy(void* h) { delete static_cast<Engine*>(h); }
const ct_param* ct_room_params(int* n) { if(n) *n=count; return params; }
int ct_room_prepare(void* h,double sr,int block,int ch) {
    if(!h || !(sr>=8000 && sr<=384000) || block<=0 || ch<1 || ch>2) return 0;
    auto& e=*static_cast<Engine*>(h);
    try { e.prepare(sr,ch); return 1; }
    catch(...) { e.channels=0; e.delay=0; return 0; }
}
void ct_room_set_param(void* h,int i,float v) {
    if(!h || i<0 || i>=count || !std::isfinite(v)) return;
    auto& p=params[i];
    static_cast<Engine*>(h)->target[i]=p.step==1 ? float(v>=.5f) : std::clamp(v,p.min_value,p.max_value);
}
void ct_room_process(void* h,float** data,int n) {
    if(!h || !data || n<=0) return;
    auto& e=*static_cast<Engine*>(h);
    if(!e.channels || !data[0] || (e.channels==2 && !data[1])) return;
    e.process(data,n);
}
int ct_room_latency(void* h) { return h?static_cast<Engine*>(h)->delay:0; }
void ct_room_reset(void* h) {
    if(h && static_cast<Engine*>(h)->channels) static_cast<Engine*>(h)->reset();
}
float ct_room_meter(void* h,int i) {
    return h && i>=0 && i<3 ? static_cast<Engine*>(h)->meter[i].load() : -120;
}
