// SPDX-License-Identifier: AGPL-3.0-only
#include "dynamics.h"
using namespace ct;
namespace {
struct Glue : Base {
    static constexpr ct_param table[]={
        {"amount","壓縮量","%",0,100,45,0.1f,0},
        {"mix","混合","%",0,100,100,0.1f,2},
        {"threshold","門檻","dB",-48,0,-22,0.1f,1},
        {"ratio","比例",":1",1,10,3,0.1f,1},
        {"attack","起音","ms",0.5f,80,12,0.1f,1},
        {"release","釋放","ms",25,600,120,1,1},
        {"makeup","自動補償","%",0,100,65,1,1},bypass};
    double energy=0,detector=0,comp=0,hp[2]{},low=0;
    void init(){detector=coef(sr,5);low=coef(sr,1000/(2*pi*75));}
    void reset(){hp[0]=hp[1]=energy=comp=0;}
    void step(const double* x,const double* key,double* y,const double* p){
        double power=0;
        for(int c=0;c<ch;++c){
            follow(hp[c],key[c],low);
            power=std::max(power,sq(key[c]-hp[c]));
        }
        follow(energy,power,detector);
        const double amount=p[0]*.01, slope=1-1/(1+amount*(p[3]-1));
        const double threshold=p[2]+(0.45-amount)*18;
        const double over=db(std::sqrt(energy))-threshold;
        // 8 dB soft knee with a continuous first derivative.
        const double target=slope*(over<-4?0:over<4?sq(over+4)/16:over);
        follow(gr,target,coef(sr,target>gr?p[4]:p[5]));
        // Compensate a nominal -16 dBFS vocal, cap room-tone lift.
        follow(comp,std::clamp((-16-threshold)*slope,0.,9.)*p[6]*.01,coef(sr,35));
        const double gain=1+p[1]*.01*(amp(comp-gr)-1);
        for(int c=0;c<ch;++c)y[c]=x[c]*gain;
    }
};
}
CT_INSTANCE(glue,Glue)
CT_SIDE(glue)
