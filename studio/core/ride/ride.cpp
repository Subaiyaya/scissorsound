// SPDX-License-Identifier: AGPL-3.0-only
#include "dynamics.h"
using namespace ct;
namespace {
// Downsampled, normalised autocorrelation on a 20 ms window.
// Aperiodic events can close the boost gate before the delayed syllable ends.
struct Voice {
    double ring[256]{},lo=0,lp=0;
    int pos=0,down=0,hop=0;
    double tick(double x,int stride,int period,double filt,double previous){
        follow(lo,x,filt);follow(lp,lo,filt);
        if(++down<stride)return previous;
        down=0;
        ring[pos]=lp;pos=(pos+1)&255;
        if(++hop<period)return previous;
        hop=0;
        double best=0;
        for(int lag=std::max(3,period/2);lag<=period*7;++lag){
            double xy=0,xx=0,yy=0;
            for(int i=1;i<=period*10;++i){
                double a=ring[(pos-i)&255],b=ring[(pos-i-lag)&255];
                xx+=a*a;yy+=b*b;xy+=a*b;
            }
            best=std::max(best,2*xy/(xx+yy+1e-15));
        }
        return best;
    }
};
struct Ride : Base {
    static constexpr ct_param table[]={
        {"target","目標 RMS","dB",-36,-10,-20,.1f,0},
        {"range","調整範圍","dB",0,15,6,.1f,2},
        {"speed","反應時間","ms",50,900,240,1,0},
        {"floor","底噪門檻","dB",-70,-30,-48,1,1},
        {"voice","有聲判定","%",45,95,70,1,1},bypass};
    Voice voice[2];
    std::vector<std::array<float,2>> line;
    double rms=0,fast=0,periodic[2]{},gain=0,gate=0,k=0,quick=0,filt=0,closing=0;
    int pos=0,stride=0,hop=0;
    void init(){
        delay=int(std::round(.026*sr));line.resize(delay);
        stride=int(std::round(sr/6000));hop=int(std::round(sr/stride*.002));
        k=coef(sr,90);quick=coef(sr,5);filt=coef(sr,1000/(2*pi*2100));closing=coef(sr,1.6);
    }
    void reset(){
        pos=0;gate=rms=fast=gain=periodic[0]=periodic[1]=0;
        voice[0]=voice[1]=Voice{};
        std::fill(line.begin(),line.end(),std::array<float,2>{});
    }
    void step(const double* x,const double*,double* y,const double* p){
        double power=0,confidence=0;
        for(int c=0;c<ch;++c){
            power+=sq(x[c])/ch;
            periodic[c]=voice[c].tick(x[c],stride,hop,filt,periodic[c]);
            confidence=std::max(confidence,periodic[c]);
        }
        follow(fast,power,quick); follow(rms,power,k);
        double voiced=std::clamp((confidence-p[4]*.01)*8,0.,1.)
                     *std::clamp((db(std::sqrt(fast))-p[3])/7,0.,1.);
        follow(gate,voiced,voiced<gate?closing:k);
        double request=std::clamp(p[0]-db(std::sqrt(rms)),-p[1],p[1]);
        follow(gain,request>0?request*voiced:request,coef(sr,p[2]));
        double applied=gain>0?gain*gate:gain;
        gr=std::max(0.,-applied);
        for(int c=0;c<ch;++c){
            float drySample=line[pos][c];
            line[pos][c]=original[c]; original[c]=drySample;
            y[c]=safe(drySample)*amp(applied);
        }
        if(++pos==delay)pos=0;
    }
};
}
CT_INSTANCE(ride,Ride)
