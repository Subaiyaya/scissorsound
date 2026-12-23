// SPDX-License-Identifier: AGPL-3.0-only
#include "meter.h"
using namespace ct;
namespace {
struct Push : Base {
    static constexpr ct_param table[]={
        {"drive","推入","dB",0,24,3,.1f,0},
        {"ceiling","輸出上限","dBTP",-12,0,-1,.1f,2},
        {"release","釋放","ms",30,600,120,1,1},
        {"key","側鏈強度","%",0,100,100,1,1},bypass};
    TruePeak input,output;
    KWeight k[2];
    struct Frame{float dry[2];double driven[2];};
    std::vector<Frame> line;
    std::vector<double> energy,attack;
    double sum=0,env=1,acc=0;
    // Monotonic queue. Every peak stays in force until its delayed FIR
    // support has passed, even if a larger, earlier peak is releasing.
    struct Peak{double value;unsigned long long expires;};
    std::vector<Peak> queue;
    unsigned long long time=0;
    int first=0,last=0,pos=0,attackPos=0,energyPos=0;
    int next(int i) const {return i+1==int(queue.size())?0:i+1;}
    int prev(int i) const {return i?i-1:int(queue.size())-1;}
    double held(double peak){
        while(first!=last && queue[first].expires<=time)first=next(first);
        while(first!=last && queue[prev(last)].value<=peak)last=prev(last);
        queue[last]={peak,time+delay+TruePeak::half+1};
        last=next(last); ++time;
        return queue[first].value;
    }
    void init(){
        input.init();output.init();
        delay=int(std::ceil(.005*sr))+TruePeak::half;
        queue.resize(delay+TruePeak::half+3);
        line.resize(delay);attack.resize(delay-2*TruePeak::half);
        energy.resize(int(std::round(3*sr)));
    }
    void reset(){
        input.reset();output.reset();
        for(auto& filter:k)filter.init(sr);
        std::fill(energy.begin(),energy.end(),0.);
        std::fill(line.begin(),line.end(),Frame{});
        std::fill(attack.begin(),attack.end(),1.);
        time=0;first=last=pos=attackPos=energyPos=0;
        env=1;acc=double(attack.size());sum=0;
    }
    void prime(const double* p){
        env=1/amp(p[1]-.35);
        std::fill(attack.begin(),attack.end(),env);
        acc=env*attack.size();
    }
    void step(const double* x,const double* key,double* y,const double* p){
        double drive=amp(p[0]),u[2]={x[0]*drive,x[1]*drive};
        double peak=std::max(input.tick(u,ch),std::max(std::abs(key[0]),std::abs(key[1]))*drive*p[3]*.01);
        // Average the attack over the lookahead. Hold through the FIR's support.
        double limit=amp(p[1]-.35);
        double request=1/std::max(limit,held(peak));
        if(request<env)env=request;
        else follow(env,request,coef(sr,p[2]));
        acc+=env-attack[attackPos];attack[attackPos]=env;
        if(++attackPos==int(attack.size()))attackPos=0;
        double gain=std::clamp((acc/attack.size())*limit,0.,1.);
        gr=-db(gain);
        for(int c=0;c<ch;++c){
            auto& frame=line[pos];
            y[c]=frame.driven[c]*gain;
            frame.driven[c]=u[c];
            float sample=frame.dry[c];frame.dry[c]=original[c];original[c]=sample;
        }
        if(++pos==delay)pos=0;
    }
    void post(const float* result){
        double x[2]={safe(result[0]),safe(result[1])};
        tp=std::max(tp,output.tick(x,ch));
        double power=0;
        for(int c=0;c<ch;++c)power+=sq(k[c].tick(x[c]));
        sum+=power-energy[energyPos];energy[energyPos]=power;
        if(++energyPos==int(energy.size()))energyPos=0;
        lufs=std::max(-120.,-.691+db(std::sqrt(std::max(0.,sum)/energy.size())));
    }
};
}
CT_INSTANCE(push,Push)
CT_SIDE(push)
