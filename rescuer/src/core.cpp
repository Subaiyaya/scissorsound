// SPDX-License-Identifier: AGPL-3.0-only
#include "pt.h"
#include "PitchUtils.h"
#include "Join.h"
#include <world/dio.h>
#include <world/common.h>
#include <world/cheaptrick.h>
#include <world/stonemask.h>
#include <vector>
#include <numbers>
#include <memory>
#include <new>

using namespace pt;
using Samples=std::vector<float>;
struct PTCore {
    int rate=0;
    Samples input,f0,curve,audio;
    std::vector<PTNote> notes;
    bool legacy=false;
};
PTCore* pt_create(uint32_t abi){return abi==PT_ABI ? new(std::nothrow) PTCore : nullptr;}
void pt_destroy(PTCore* p){delete p;}
void pt_reset(PTCore* p){if(p){int rate=p->rate; *p={};p->rate=rate;}}
int pt_prepare(PTCore* p,int32_t rate){
    if(!p||rate<22050||rate>96000)return PT_INVALID;
    pt_reset(p);p->rate=rate;return PT_OK;
}
int32_t pt_latency(const PTCore*){return 0;}
int32_t pt_frames(const PTCore* p){return p?int(p->f0.size()):0;}
const float* pt_f0(const PTCore* p){return p?p->f0.data():nullptr;}
const float* pt_curve(const PTCore* p){return p?p->curve.data():nullptr;}
int32_t pt_count(const PTCore* p){return p?int(p->notes.size()):0;}
const PTNote* pt_notes(const PTCore* p){return p?p->notes.data():nullptr;}
#include "Warp.h"
int32_t pt_detect_key(const PTNote* notes,int32_t count){
    if(!notes||count<1||count>120001)return -1;
    double hist[12]{};
    for(int i=0;i<count;++i){
        auto& n=notes[i];
        if(n.size!=sizeof(n)||!(n.center>0&&n.center<=127)||n.end<=n.begin)return -1;
        hist[int(std::lround(n.center))%12]+=std::sqrt(double(n.end)-n.begin);
    }
    // Krumhansl-Kessler pitch-class profiles, Pearson correlation.
    constexpr double profiles[2][12]={{6.35,2.23,3.48,2.33,4.38,4.09,2.52,5.19,2.39,3.66,2.29,2.88},
                                      {6.33,2.68,3.52,5.38,2.60,3.53,2.54,4.75,3.98,2.69,3.34,3.17}};
    double best=-2;int result=-1;
    for(int mode=0;mode<2;++mode)for(int key=0;key<12;++key){
        double sum=0,h=0;
        for(int i=0;i<12;++i){sum+=profiles[mode][i];h+=hist[i];}
        double a=0,b=0,v=0;
        for(int i=0;i<12;++i){
            double x=profiles[mode][i]-sum/12,y=hist[(i+key)%12]-h/12;
            a+=x*x;b+=y*y;v+=x*y;
        }
        double score=b>0?v/std::sqrt(a*b):-2;
        if(score>best){best=score;result=mode*12+key;}
    }
    return result;
}
float pt_snap(float m,int32_t key,int32_t scale){
    if(!std::isfinite(m)||m<1||m>127||key<0||key>11||scale<0||scale>2)return m;
    constexpr int mask[]={0xfff,0xab5,0x5ad};
    float best=0;
    for(int i=1;i<=127;++i)
        if((mask[scale] & (1<<((i+12-key)%12))) && (best==0||std::abs(i-m)<std::abs(best-m)))best=float(i);
    return best;
}
namespace {
float median(const Samples& f,int a,int b){
    Samples v(f.begin()+a,f.begin()+b);
    auto mid=v.begin()+v.size()/2;
    std::nth_element(v.begin(),mid,v.end());return freqToMidi(*mid);
}
void segment(PTCore& c){
    auto add=[&](int a,int b){
        if(b-a<8)return;
        float m=stableMidi(c.f0,a,b,median(c.f0,a,b));
        c.notes.push_back({sizeof(PTNote),a,b,m,m,0,1,1,0,.7f,25,a,b});
    };
    int i=0,n=pt_frames(&c);
    while(i<n){
        if(!c.f0[i]){++i;continue;}
        int a=i;
        while(i<n&&c.f0[i])++i;
        for(int j=a+12;j+12<=i;++j){
            if(std::abs(median(c.f0,j-10,j)-median(c.f0,j,j+10))<.78f)continue;
            int edge=j;
            for(int k=j+1;k<std::min(i-10,j+8);++k)
                if(std::abs(c.f0[k]-c.f0[k-1])>std::abs(c.f0[edge]-c.f0[edge-1]))edge=k;
            add(a,edge);a=edge;j=edge+11;
        }
        add(a,i);
    }
}
bool valid(const PTNote& t,int prev,int frames){
    auto in=[](float x,float lo,float hi){return x>=lo&&x<=hi;};
    return t.size==sizeof(t)&&t.begin>=prev&&t.end<=frames&&t.end>t.begin
        &&in(t.center,1,127)&&in(t.target,1,127)&&in(t.flat,0,1)&&in(t.vibrato,0,2)
        &&in(t.drift,0,2)&&in(t.strength,0,1)&&in(t.speed,0,1)&&in(t.transition,0,120);
}
float interp(const Samples& v,double x){
    int i=int(x);
    if(i<0||i>=int(v.size()))return 0;
    if(i+1==v.size())return v[i];
    return v[i]+float(x-i)*(v[i+1]-v[i]);
}
// Refine the fundamental phase with the waveform itself. A small search
// radius avoids jumping to a neighbouring harmonic on breathy vowels.
double alignPulse(const Samples& input,double previous,double predicted,double period,int fs){
    double best=1e10,match=predicted;
    int step=std::max(1,fs/16000),radius=int(period*.08);
    auto search=[&](double center,int size,int stride){
        for(int d=-size;d<=size;d+=stride){
            double candidate=center+d;
            if(std::abs(candidate-predicted)>period*.09)continue;
            double err=0,sum=1e-10;
            for(int k=-int(period*.5);k<=int(period*.5);k+=step){
                float u=interp(input,previous+k),v=interp(input,candidate+k);
                err+=(u-v)*(u-v);sum+=u*u+v*v;
            }
            double offset=(candidate-predicted)/period;
            double score=err/sum+5*offset*offset;
            if(score<best){best=score;match=candidate;}
        }
    };
    search(predicted,radius,step);
    search(match,step,1);
    return match;
}

// Retain unpitched attacks even within a voiced run. High frequencies
// alone are insufficient: a bright, periodic vowel must still transpose.
float voicedMix(const Samples& input,int center,int first,int last,int fs,int period){
    double power=1e-12,high=0,err=0,ref=1e-12;
    int lag=std::max(1,int(std::round(fs/22050.)));
    for(int k=std::max({first,center-fs/250,lag});k<std::min(last,center+fs/250);++k){
        double v=input[k],d=v-input[k-lag],u=interp(input,k-period);
        power+=v*v;high+=d*d;err+=(u-v)*(u-v);ref+=v*v+u*u;
    }
    return float(1-std::clamp((high/power-.15)*4,0.,1.)*std::clamp((err/ref-.25)*2.,0.,1.));
}

#include "WideShift.h"

// Integrate the measured cycles and lock each pulse to the local fundamental.
// Map output pulses to the nearest source pulse without stretching its waveform.
void synth(const PTCore& c,const Samples& dest,Samples& y){
    const int fs=c.rate, N=int(y.size());
    const double hop=fs/200.,tau=2*std::numbers::pi;
    for(int b=0;b<int(dest.size());){
        if(!dest[b]||dest[b]==c.f0[b]){++b;continue;}
        int a=b++;
        while(b<int(dest.size())&&dest[b]&&dest[b]!=c.f0[b])++b;
        int first=int(a*hop),last=std::min(N,int(b*hop));
        if(last<=first)continue;
        Samples acc(last-first),weight(last-first);
        auto period=[&](const Samples& f,double x){return double(fs)/interp(f,std::clamp(x/hop,double(a),double(b-1)));};
        float excursion=0;
        for(int i=a;i<b;++i)excursion=std::max(excursion,std::abs(freqToMidi(dest[i])-freqToMidi(c.f0[i])));
        // Keep the original waveform for small edits. The spectral
        // table becomes preferable before pulse overlap deteriorates.
        bool wide=excursion>3.5f;
        if(wide){
            spectralShift(c,dest,a,b,first,last,acc);
            std::fill(weight.begin(),weight.end(),1.f);
        }else{
        std::vector<double> pulses;
        for(double x=first;x<last;){
            double P=period(c.f0,x);
            double re=0,im=0;
            for(int k=std::max(0,int(x-P));k<std::min(N,int(x+P));++k){
                double phase=tau*(k-x)/P;
                double s=c.input[k]*(1+std::cos(.5*phase));
                re+=s*std::cos(phase);im+=s*std::sin(phase);
            }
            double adjust=std::atan2(im,re)/tau;
            x+=P*(pulses.empty()?adjust:std::clamp(adjust,-.12,.12));
            if(!pulses.empty()){
                // Preserve a strictly increasing grid even across F0 jumps.
                double previous=pulses.back();
                x=std::max(previous+.5*period(c.f0,previous),alignPulse(c.input,previous,x,P,fs));
            }
            pulses.push_back(x);x+=P;
        }
        double x=pulses.front();
        size_t j=0;
        while(x<last+fs/55.){
            while(j+1<pulses.size()&&2*x>pulses[j]+pulses[j+1])++j;
            double s=pulses[j],P=period(dest,x),Q=period(c.f0,s);
            // On downshifts avoid overlapping opposing phases. On upshifts
            // keep some extra waveform around the shorter output period.
            double width=P<Q?P+.45*(Q-P):Q;
            size_t next=j;
            if(x>s&&j+1<pulses.size())next=j+1;
            if(x<s&&j)next=j-1;
            float fraction=next!=j?float(std::clamp((x-s)/(pulses[next]-s),0.,.5)):0.f;
            for(int k=std::max(first,int(x-width)+1);k<std::min(last,int(x+width)+1);++k){
                float w=float(.5+.5*std::cos(.5*tau*(k-x)/width));
                float sample=interp(c.input,s+k-x);
                if(fraction>0)sample+=fraction*(interp(c.input,pulses[next]+k-x)-sample);
                acc[k-first]+=w*sample;weight[k-first]+=w;
            }
            x+=period(dest,x+P*.5);
        }
        }
        // Follow the original short-term level without modulating individual
        // cycles. Bound both the gain and the peak of the corrected signal.
        Samples gain,voiced;
        for(int i=a;i<=b;++i){
            double dry=1e-9,wet=1e-9;
            int center=int(i*hop);
            float peak=0;
            for(int k=std::max(first,center-fs/50);k<std::min(last,center+fs/50);++k){
                float v=weight[k-first]>.001f?acc[k-first]/weight[k-first]:c.input[k];
                dry+=c.input[k]*c.input[k];wet+=v*v;
                peak=std::max(peak,std::abs(v));
            }
            float scale=wide?float(std::sqrt(dry/wet)):float(std::clamp(std::sqrt(dry/wet),.75,1.8));
            if(peak>0)scale=std::min(scale,.997f/peak);
            gain.push_back(scale);
            voiced.push_back(voicedMix(c.input,center,first,last,fs,int(std::round(period(c.f0,center)))));
        }
        if(c.legacy){
            // 只用於辨識舊快取，避免覆寫分段重錄保留的自訂聲音。
            for(int k=first;k<last;++k){
                float fade=std::min(1.f,std::min(k-first,last-1-k)/(fs*.012f));
                float w=weight[k-first];
                double frame=(k-first)/hop;
                if(w>.001f)y[k]+=fade*interp(voiced,frame)*(acc[k-first]/w*interp(gain,frame)-y[k]);
            }
            continue;
        }
        for(int k=0;k<last-first;++k)
            acc[k]=weight[k]>.001f?acc[k]/weight[k]*interp(gain,k/hop):y[first+k];
        const int N=last-first,edge=std::min(N/2,int(fs*.012));
        if(!edge)continue;
        // 兩端用乾聲為相位基準，搜尋重疊窗內最接近的脈衝。位移只作用在
        // 交接附近，平滑歸零，不改變首尾樣本、時間錨點或整段音高。
        int radius=std::min(edge/3,fs/250),stride=std::max(1,fs/16000);
        int l=bestLag(y.data()+first+radius,acc.data()+radius,edge-2*radius,radius,stride);
        int r=bestLag(y.data()+last-edge+radius,acc.data()+N-edge+radius,edge-2*radius,radius,stride);
        const int reach=std::min(N/2,fs/25);
        auto align=[&](int k,int shift,int d){
            if(!shift||d>=reach)return;
            double t=std::clamp((reach-d)/double(std::max(1,reach-edge)),0.,1.);
            weight[k]=interp(acc,std::clamp(k+shift*t*t*(3-2*t),0.,double(N-1)));
        };
        weight=acc;
        for(int k=0;k<reach;++k){align(k,l,k);align(N-1-k,r,k);}
        // 位移後再次匹配交接處的局部能量。先前的 40 ms 平均無法反映快速收尾。
        auto match=[&](int base){
            double src=1e-9,wet=1e-9;
            for(int j=base;j<base+edge;++j){
                src+=double(y[first+j])*y[first+j];wet+=double(weight[j])*weight[j];
            }
            return float(std::clamp(std::sqrt(src/wet),.8,1.4));
        };
        float leftScale=match(0),rightScale=match(N-edge);
        for(int j=0;j<reach;++j){
            float u=std::clamp(float(reach-j)/std::max(1,reach-edge),0.f,1.f);
            u=u*u*(3-2*u);
            for(int side:{0,1}){
                int k=side?N-1-j:j;
                float limit=std::max(.997f,std::abs(y[first+k]));
                weight[k]=std::clamp(weight[k]*(1+u*((side?rightScale:leftScale)-1)),-limit,limit);
            }
        }
        float cl=coherence(y.data()+first,weight.data(),edge);
        float cr=coherence(y.data()+last-edge,weight.data()+N-edge,edge);
        for(int k=0;k<N;++k){
            float fade=std::min(1.f,float(std::min(k,N-1-k))/edge);
            float v=interp(voiced,k/hop);
            y[first+k]=bridge(y[first+k],weight[k],fade*v,k<edge?cl:k>=N-edge?cr:1.f);
        }
    }
}
}
// Fold voiced periods around the target grid for complete flattening.
// Adjacent cycles share a slowly changing waveform while the pulse timing
// stays fixed. Keep the original consonants and edge crossfades.
static void lockPeriods(const PTCore& c,const PTNote& t,Samples& y){
    if(t.flat!=1.f)return;
    const double period=double(c.rate)/std::min(.45f*c.rate,midiToFreq(t.target));
    const int resolution=int(std::ceil(period*2));
    for(int j=t.begin;j<t.end;){
        if(!c.f0[j]){++j;continue;}
        int begin=j;
        while(j<t.end&&c.f0[j])++j;
        int l=int(begin*(c.rate/200.)),r=std::min(int(y.size()),int(j*(c.rate/200.)));
        if(r-l<3*period)continue;
        int groups=std::max(1,int(std::round((r-l)/(.14*c.rate))));
        std::vector<Samples> table(groups,Samples(resolution+1));
        for(int g=0;g<groups;++g){
            double center=l+(g+.5)*(r-l)/groups;
            double base=l+std::round((center-l)/period-.5)*period;
            for(int k=0;k<resolution;++k){
                double x=base+k*period/resolution;
                double sum=0,w=0;
                for(int d=-1;d<=1;++d){
                    double q=x+d*period;
                    if(q<l||q>=r-1)continue;
                    double weight=.5+.5*std::cos(std::numbers::pi*(q-center)/(2*period));
                    sum+=weight*interp(y,q);w+=weight;
                }
                table[g][k]=w>0?float(sum/w):0.f;
            }
            // Near the noise floor the high-frequency residue would repeat
            // on every cycle. Smooth it circularly, keeping the phase intact.
            double power=0;
            for(float v:table[g])power+=v*v;
            if(power<resolution*1e-6){
                Samples tmp=table[g];
                int span=std::max(1,int(std::round(c.rate/12000.)));
                for(int i=0;i<resolution;++i){
                    double sum=0;
                    for(int j=-span;j<=span;++j)sum+=tmp[(i+j+resolution)%resolution];
                    table[g][i]=float(sum/(2*span+1));
                }
            }
            table[g][resolution]=table[g][0];
        }
        int fade=std::max(1,int(std::min(.005*c.rate,double(r-l)*.1)));
        for(int i=l;i<r;++i){
            double a=std::clamp((i-l)*double(groups)/(r-l)-.5,0.,double(groups-1));
            int k=int(a);
            double phase=std::fmod(double(i-l),period)*resolution/period;
            float v=interp(table[k],phase);
            if(k+1<groups)v+=float(a-k)*(interp(table[k+1],phase)-v);
            float w=std::min(1.f,float(std::min(i-l,r-1-i))/fade);
            y[i]+=w*w*(3-2*w)*(v-y[i]);
        }
    }
}
// 已分析的片段只需重新合成，不再執行 WORLD。
int pt_cached(PTCore* p,const float* raw,int n,const float* pitch,int frames) try {
    if(!p||!p->rate||!raw||!pitch||n<1||n>p->rate*600||frames<1||frames>120001)return PT_INVALID;
    p->input.assign(raw,raw+n);
    p->f0.assign(pitch,pitch+frames);
    segment(*p);return PT_OK;
} catch(...){return PT_MEMORY;}
int pt_analyze(PTCore* p,const float* x,int32_t n) try {
    if(!p||!x||!p->rate||n<p->rate/10||n>p->rate*60)return PT_INVALID;
    PTCore c;c.rate=p->rate;c.input.assign(x,x+n);
    for(auto v:c.input)if(!std::isfinite(v)||std::abs(v)>64)return PT_INVALID;
    DioOption o;InitializeDioOption(&o);o.frame_period=5;o.f0_floor=65;o.f0_ceil=1050;
    o.speed=std::clamp(c.rate/16000,1,6);
    int len=GetSamplesForDIO(c.rate,n,5);
    std::vector<double> d(x,x+n),time(len),raw(len),refined(len);
    Dio(d.data(),n,c.rate,&o,time.data(),raw.data());
    StoneMask(d.data(),n,c.rate,time.data(),raw.data(),len,refined.data());
    for(auto v:refined)c.f0.push_back(v>=65&&v<=1050?float(v):0.f);
    // A fricative can produce a spurious low F0 just before a vowel.
    // Only reconsider the first 10 ms of each voiced run. Require both
    // a strong high band and a poor match across adjacent cycles.
    int run=0;
    for(int i=0;i<len;++i){
        if(!c.f0[i]){run=0;continue;}
        if(++run>2)continue;
        int center=int(std::round(i*(c.rate/200.)));
        int period=int(std::round(c.rate/c.f0[i]));
        int lag=std::max(1,int(std::round(c.rate/22050.)));
        if(center<period||center+period>n)continue;
        double high=0,power=1e-12,cross=0,energy=1e-12;
        for(int k=center-period;k<center;++k){
            double u=x[k],v=x[k+period],d=u-x[k+lag];
            high+=d*d;power+=u*u;
            cross+=u*v;energy+=u*u+v*v;
        }
        if(high>.35*power&&2*cross<.2*energy)c.f0[i]=0;
    }
    segment(c);c.curve=c.f0;c.audio=c.input;*p=std::move(c);
    return p->notes.empty()?PT_NO_VOICE:PT_OK;
} catch(...){return PT_MEMORY;}
// Adjacent notes receiving the same plain shift form one continuous
// transposition. A fade back to dry at each detected split bends vibrato.
static bool sameShift(const PTNote& left,const PTNote& right){
    auto plain=[](const PTNote& n){
        return !n.flat&&!n.strength&&n.vibrato==1&&n.drift==1&&n.target!=n.center;
    };
    return left.end==right.begin&&plain(left)&&plain(right)&&
        std::abs((left.target-left.center)-(right.target-right.center))<.0001f;
}
int pt_render(PTCore* p,const PTNote* notes,int32_t count) try {
    if(!p||p->input.empty()||!notes||count<=0||count>pt_frames(p))return PT_INVALID;
    int prev=0;
    Samples out=p->f0;
    for(int j=0;j<count;++j){
        const auto& t=notes[j];
        if(!valid(t,prev,pt_frames(p)))return PT_INVALID;
        prev=t.end;
        if(t.center==t.target&&!t.flat&&!t.strength&&t.vibrato==1&&t.drift==1)continue;
        int L=t.end-t.begin;
        bool joinLeft=j>0&&sameShift(notes[j-1],t);
        bool joinRight=j+1<count&&sameShift(t,notes[j+1]);
        for(int i=t.begin;i<t.end;++i){
            float f=p->f0[i];if(!f)continue;
            float sum=0;int num=0;
            for(int k=std::max(t.begin,i-19);k<std::min(t.end,i+20);++k)
                if(p->f0[k]){sum+=freqToMidi(p->f0[k]);++num;}
            float slow=sum/num;
            float dev=(slow-t.center)*t.drift+(freqToMidi(f)-slow)*t.vibrato;
            float speed=1-std::exp(-(i-t.begin+1)*5.f/(1+160*(1-t.speed)));
            float shaped=midiToFreq(t.target+dev*(1-t.strength*speed));
            float corrected=t.flat==1?midiToFreq(t.target):mixRetune(shaped,midiToFreq(t.target),t.flat);
            float edge=float(std::min(joinLeft?L:i-t.begin+1,joinRight?L:t.end-i));
            float blend=std::min(1.f,edge/std::max(1.f,std::min(t.transition/5,L*.2f)));
            blend=blend*blend*(3-2*blend);
            out[i]=mixRetune(f,corrected,blend);
            // Bound only the physical synthesis frequencies, never the
            // distance from the original pitch.
            out[i]=std::clamp(out[i],midiToFreq(1.f),std::min(midiToFreq(127.f),.45f*p->rate));
        }
    }
    Samples y=p->input;synth(*p,out,y);
    for(int j=0;j<count;++j)lockPeriods(*p,notes[j],y);
    int rc=warp(*p,notes,count,y,out);if(rc)return rc;
    p->curve.swap(out);p->audio.swap(y);return PT_OK;
} catch(...){return PT_MEMORY;}
int pt_render_v3(PTCore* p,const PTNote* notes,int32_t count){
    if(!p)return PT_INVALID;
    p->legacy=true;int rc=pt_render(p,notes,count);p->legacy=false;return rc;
}
int pt_process(const PTCore* p,int64_t offset,float* y,int32_t n){
    if(!p||!y||offset<0||n<0||offset>int64_t(p->audio.size())-n)return PT_INVALID;
    std::copy_n(p->audio.data()+offset,n,y);return PT_OK;
}
