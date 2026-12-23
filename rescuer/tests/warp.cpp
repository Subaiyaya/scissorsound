#include "pt.h"
#include <vector>
#include <cmath>
#include <cstdio>
#include <memory>
#include <random>
#include <fstream>
#include <string>
#include <algorithm>
#include <numbers>
#define CHECK(cond) if(!(cond)){std::fprintf(stderr,"line %d: %s\n",__LINE__,#cond);return 1;}
int main(){
    std::unique_ptr<PTCore,decltype(&pt_destroy)> engine(pt_create(PT_ABI),pt_destroy);
    auto p=engine.get();
    CHECK(pt_snap(1.f,0,1)==2.f&&pt_snap(127.f,0,0)==127.f);
    for(int sr:{44100,48000,96000}){
        int N=sr*2;
        std::vector<float> x(N),y(N);
        std::mt19937 rng(97);
        std::uniform_real_distribution<float> noise(-.5f,.5f);
        const int attack=sr*3/4;
        for(int i=0;i<N;++i){
            x[i]=.4f*std::sin(2*std::numbers::pi*220*i/sr);
            if(std::abs(i-attack)<sr/125)x[i]=noise(rng);
        }
        CHECK(!pt_prepare(p,sr)&&!pt_analyze(p,x.data(),N));
        PTNote n[]={{sizeof(PTNote),0,150,57,57,0,1,1,0,1,0,0,170},
                    {sizeof(PTNote),150,250,57,57,0,1,1,0,1,0,170,270},
                    {sizeof(PTNote),250,400,57,57,0,1,1,0,1,0,270,400}};
        for(int op=0;op<3;++op){
            if(op==1)n[1].right=n[2].left=235;
            if(op==2)n[0].right=n[1].left=130;
            CHECK(pt_render(p,n,3)==PT_OK);
            CHECK(!pt_process(p,0,y.data(),N));
            int dest=int(std::round(n[1].left*sr/200.));
            for(int k=-sr/100;k<sr/100;++k){CHECK(y[dest+k]==x[attack+k]);}
            float peak=0,minRms=1,maxStep=0;
            for(int k=1;k<N;++k){
                peak=std::max(peak,std::abs(y[k]));
                if(std::abs(k-dest)>sr/100)maxStep=std::max(maxStep,std::abs(y[k]-y[k-1]));
            }
            for(int k=0;k+sr/50<N;k+=sr/100){
                double e=0;
                for(int i=k;i<k+sr/50;++i)e+=y[i]*y[i];
                minRms=std::min(minRms,float(std::sqrt(e/(sr/50))));
            }
            std::printf("WSOLA sr=%d op=%d onset_delta=0 peak=%.3f minRMS=%.3f maxStep=%.4f\n",sr,op,peak,minRms,maxStep);
            CHECK(peak<=.501f&&minRms>.10f&&maxStep<.1f);
            if(sr==48000)std::ofstream("out/warp"+std::to_string(op)+".f32",std::ios::binary).write((const char*)y.data(),N*4);
        }
        n[1].left=n[0].right-1;CHECK(pt_render(p,n,3)==PT_TIME);
        std::vector<float> prev(N);CHECK(!pt_process(p,0,prev.data(),N)&&prev==y);
        n[1].left=n[0].right;n[1].right=n[2].left=350;CHECK(pt_render(p,n,3)==PT_OK);
        n[1].right=n[2].left=n[1].left+10;CHECK(pt_render(p,n,3)==PT_OK);
        n[1].right=n[2].left=n[1].left;CHECK(pt_render(p,n,3)==PT_TIME);
        // 位置不靠音符邊界的短子音。檢查未被剪掉、複製，亦沒有因交疊而變弱。
        for(int direction:{-1,1}){
            for(int offset:{0,367,986}){
                int start=sr*offset/1000;
                int length=sr*14/1000;
                for(int k=0;k<N;++k){
                    x[k]=.18f*std::sin(2*std::numbers::pi*220*k/sr);
                    if(k>=start&&k<start+length)x[k]=noise(rng);
                }
                CHECK(pt_analyze(p,x.data(),N)==PT_OK);
                int bound=200+direction*60;
                PTNote pair[]={{sizeof(PTNote),0,200,57,57,0,1,1,0,1,0,0,bound},
                               {sizeof(PTNote),200,400,57,57,0,1,1,0,1,0,bound,400}};
                CHECK(pt_render(p,pair,2)==PT_OK&&pt_process(p,0,y.data(),N)==PT_OK);
                int expected=offset==0?0:offset==986?sr*bound/200-length:
                    int(std::lround((start+.5*length)*bound/200.-.5*length));
                int hit=-1,duplicates=0;
                for(int k=0;k<=N-length;++k)
                    if(x[start]==y[k]&&std::equal(x.begin()+start,x.begin()+start+length,y.begin()+k)){
                        hit=k;++duplicates;
                    }
                auto high=[](const std::vector<float>& audio){
                    double energy=0;
                    for(size_t i=1;i<audio.size();++i){
                        double d=audio[i]-audio[i-1];energy+=d*d;
                    }
                    return energy;
                };
                double gain=10*std::log10(high(y)/high(x));
                std::printf("burst sr=%d stretch=%d start=%d copies=%d timeError=%.3fms HF=%.3fdB\n",
                    sr,bound,offset,duplicates,(hit-expected)*1000./sr,gain);
                CHECK(duplicates==1&&std::abs(hit-expected)<=sr/500&&std::abs(gain)<.5);
            }
        }
        // Correlation at the requested period must dominate a half-period
        // impostor, especially when lowering a sine by an octave.
        for(int k=0;k<N;++k)x[k]=float(.85*std::sin(2*std::numbers::pi*220*k/sr));
        CHECK(pt_analyze(p,x.data(),N)==PT_OK);
        for(int steps:{-24,-12,-7,-5,5,7,12,24}){
            PTNote note{sizeof(PTNote),0,400,57,57.f+steps,0,1,1,0,1,0,0,400};
            CHECK(pt_render(p,&note,1)==PT_OK&&pt_process(p,0,y.data(),N)==PT_OK);
            double period=sr/(220*std::exp2(steps/12.0));
            auto corr=[&](double lag){
                double energy=1e-14,product=0;
                for(int k=sr/4;k<7*sr/4;++k){
                    int at=k+int(lag);
                    double u=y[k],v=y[at]+(lag-int(lag))*(y[at+1]-y[at]);
                    product+=2*u*v;energy+=u*u+v*v;
                }
                return product/energy;
            };
            double peak=0,quietest=1;
            for(int k=0;k<N;++k){
                CHECK(std::isfinite(y[k]));peak=std::max(peak,std::abs(double(y[k])));
            }
            for(int a=sr/10;a<18*sr/10;a+=sr/100){
                double energy=0;
                for(int k=a;k<a+sr/25;++k)energy+=y[k]*y[k];
                quietest=std::min(quietest,std::sqrt(energy/(sr/25)));
            }
            double score=-1;int cents=0;
            for(int c=-18;c<=18;++c){
                double r=corr(period*std::exp2(-c/1200.0));
                if(r>score){score=r;cents=c;}
            }
            double half=corr(period*.5);
            std::printf("range sr=%d semitones=%d error=%d corr=%.5f half=%.5f peak=%.5f minRms=%.5f\n",
                        sr,steps,cents,score,half,peak,quietest);
            CHECK(peak<=1.0&&quietest>.08&&score>.9&&score>half+.01&&std::abs(cents)<=5);
        }
        PTNote keys[8]{};
        float c[]={60,62,64,65,67,69,71,72};
        for(int j=0;j<8;++j){keys[j].size=sizeof(PTNote);keys[j].center=c[j];keys[j].end=(j==0||j==7)?100:40;}
        CHECK(pt_detect_key(keys,8)==0);
    }
}
