// K weighting and Hann-windowed interpolation adapted from libebur128 1.2.6.
// Copyright 2011 Jan Kokemüller. MIT, see COPYING.libebur128.
#pragma once
#include "dynamics.h"
namespace ct {
struct Biquad {
    double b0=1,b1=0,b2=0,a1=0,a2=0,z1=0,z2=0;
    double tick(double x){
        double y=b0*x+z1;
        z1=b1*x-a1*y+z2;z2=b2*x-a2*y;
        return y;
    }
};
struct KWeight {
    Biquad shelf,hp;
    void init(double sr){
        double k=std::tan(pi*1681.974450955533/sr),q=.7071752369554196;
        double h=amp(3.999843853973347),b=std::pow(h,.4996667741545416);
        double a=1+k/q+k*k;
        shelf={(h+b*k/q+k*k)/a,2*(k*k-h)/a,(h-b*k/q+k*k)/a,2*(k*k-1)/a,(1-k/q+k*k)/a};
        k=std::tan(pi*38.13547087602444/sr);q=.5003270373238773;
        a=1+k/q+k*k;
        hp={1,-2,1,2*(k*k-1)/a,(1-k/q+k*k)/a};
    }
    double tick(double x){return hp.tick(shelf.tick(x));}
};
// Polyphase 8x reconstruction. All coefficients and history are preallocated.
struct TruePeak {
    static constexpr int half=24,N=2*half,phases=8;
    double fir[phases-1][N]{},samples[2][N*2]{};
    int pos=0;
    void init(){
        for(int j=1;j<phases;++j){
            double sum=0;
            for(int i=0;i<N;++i){
                double t=i-half+1-j/double(phases);
                double h=std::sin(pi*t)/(pi*t)*(.5+.5*std::cos(pi*t/half));
                fir[j-1][i]=h;sum+=h;
            }
            for(double& a:fir[j-1])a/=sum;
        }
    }
    void reset(){pos=0;for(auto& row:samples)std::fill_n(row,N*2,0.);}
    double tick(const double* x,int channels){
        double peak=0;
        for(int c=0;c<channels;++c){
            samples[c][pos]=samples[c][pos+N]=x[c];
            auto* s=samples[c]+pos+1;
            peak=std::max(peak,std::abs(s[half-1]));
            for(auto& phase:fir){
                double a=0,b=0,d=0,e=0;
                for(int i=0;i<N;i+=4){
                    a+=s[i]*phase[i]; b+=s[i+1]*phase[i+1];
                    d+=s[i+2]*phase[i+2]; e+=s[i+3]*phase[i+3];
                }
                peak=std::max(peak,std::abs((a+b)+(d+e)));
            }
        }
        if(++pos==N)pos=0;
        return peak;
    }
};
}
