// SPDX-License-Identifier: AGPL-3.0-only
#include "dynamics.h"
using namespace ct;
namespace {
// Topology-preserving state-variable band pass, unity at centre.
struct Band {
    double a=0,b=0,k=0,u=0,v=0;
    void tune(double sr,double hz,double q){
        double g=std::tan(pi*hz/sr);
        k=1/q;a=1/(1+g*(g+k));b=g;
    }
    double tick(double x){
        double bp=a*(u+b*(x-v)),lp=v+b*bp;
        u=2*bp-u;v=2*lp-v;
        return k*bp;
    }
};
struct Ess : Base {
    static constexpr ct_param table[]={
        {"amount","最大削減","dB",0,18,8,.1f,0},
        {"sense","靈敏度","%",0,100,50,1,0},
        {"listen","只聽削減","",0,1,0,1,0},
        {"release","釋放","ms",8,160,32,1,1},
        {"bias","頻段偏移","%",-100,100,0,1,1},bypass};
    static constexpr int bands=5;
    Band detect[2][bands],signal[2][bands];
    double e[bands]{},w[bands]{},total=0,fast=0,attack=0,move=0;
    void init(){
        const double fc[]={4100,5250,6650,8400,10600};
        for(int c=0;c<ch;++c) for(int i=0;i<bands;++i){
            detect[c][i].tune(sr,fc[i],3);
            signal[c][i].tune(sr,fc[i],1.18);
        }
        fast=coef(sr,2.2);attack=coef(sr,1.3);move=coef(sr,4);
    }
    void reset(){
        total=0;
        for(int i=0;i<bands;++i){
            e[i]=0;w[i]=1./bands;
            for(int c=0;c<ch;++c){
                detect[c][i].u=detect[c][i].v=signal[c][i].u=signal[c][i].v=0;
            }
        }
    }
    void step(const double* x,const double* key,double* y,const double* p){
        follow(total,sq(key[0])+sq(key[1]),fast);
        double score[bands],sum=1e-40,peak=0;
        for(int i=0;i<bands;++i){
            double power=0;
            for(int c=0;c<ch;++c)power+=sq(detect[c][i].tick(key[c]));
            follow(e[i],power,fast);
            peak=std::max(peak,e[i]);
            score[i]=sq(e[i])*std::exp((i-2)*.01*p[4]);
            sum+=score[i];
        }
        double ratio=peak/(total+1e-10);
        double target=p[0]*std::clamp((ratio-(.35-.0028*p[1]))*4.5,0.,1.)
                     *std::clamp((db(std::sqrt(peak/ch))+64)/14,0.,1.);
        follow(gr,target,target>gr?attack:coef(sr,p[3]));
        for(int i=0;i<bands;++i)follow(w[i],score[i]/sum,move);
        for(int c=0;c<ch;++c){
            double band=0;
            for(int i=0;i<bands;++i)band+=w[i]*signal[c][i].tick(x[c]);
            const double removed=band*(1-amp(-gr));
            y[c]=(1-p[2])*(x[c]-removed)+p[2]*removed;
        }
    }
};
}
CT_INSTANCE(ess,Ess)
CT_SIDE(ess)
