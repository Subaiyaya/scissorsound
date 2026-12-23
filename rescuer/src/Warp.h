// SPDX-License-Identifier: AGPL-3.0-only
#pragma once
// Offline waveform-similarity overlap-add. Both edges are pinned to the
// source. Each selected grain runs at unit speed, including onset samples.
namespace {
void stretchSpan(const float* src,int n,float* dst,int m,int fs,bool legacy){
    if(n==m){std::copy_n(src,n,dst);return;}
    if(std::min(n,m)<4){
        for(int k=0;k<m;++k)dst[k]=src[std::min(n-1,int(int64_t(k)*n/m))];
        return;
    }
    int fade=std::min({fs/80,n/4,m/4});
    int grain=2*fade;
    std::copy_n(src,grain,dst);
    int last=0;
    for(int pos=fade;pos<m-grain;pos+=fade){
        int expected=int(std::lround(double(pos)*(n-grain)/(m-grain)));
        int best=expected;
        double cost=1e30;
        int radius=std::min(fs/110,grain/2);
        int hop=std::max(1,fs/16000);
        auto search=[&](int begin,int end,int step){
            for(int i=std::max(0,begin);i<=std::min(n-grain,end);i+=step){
                double err=0,energy=1e-8;
                for(int k=0;k<fade;k+=hop){
                    double u=dst[pos+k],v=src[i+k];
                    err+=(u-v)*(u-v);energy+=u*u+v*v;
                }
                double distance=double(i-expected)/radius;
                double score=err/energy+.025*distance*distance;
                if(score<cost){cost=score;best=i;}
            }
        };
        search(expected-radius,expected+radius,hop);
        search(best-hop,best+hop,1);
        for(int k=0;k<grain;++k){
            if(k<fade){
                float w=float(k)/fade;w=w*w*(3-2*w);
                dst[pos+k]+=w*(src[best+k]-dst[pos+k]);
            }else dst[pos+k]=src[best+k];
        }
        last=pos;
    }
    int start=m-grain;
    // Include enough of the previous overlap for a smooth splice, even
    // when the final hop is one sample shorter than a full hop.
    int width=std::min(fade,last+grain-start);
    float corr=coherence(dst+start,src+n-grain,width);
    for(int k=0;k<grain;++k){
        float v=src[n-grain+k];
        if(k<width){
            float w=float(k)/width;w=w*w*(3-2*w);
            if(legacy)dst[start+k]+=w*(v-dst[start+k]);
            else dst[start+k]=bridge(dst[start+k],v,w,corr);
        }else dst[start+k]=v;
    }
}
// Find short noisy attacks before selecting WSOLA grains. A 2 ms energy
// comparison at a fixed time lag separates bursts from sustained voicing.
// Pin each accepted region at unit speed and stretch only the gaps.
struct Island{int src,dst,len;};
std::vector<Island> attacks(const float* input,int n,int m,int fs){
    std::vector<Island> islands;
    int minGap=fs/40,step=std::max(1,fs/500),lag=std::max(1,int(std::round(fs/16000.)));
    if(n==m||std::min(n,m)<minGap*2)return islands;
    int start=-1,end=-1,prevIn=0,prevOut=0;
    auto protect=[&](){
        int left=std::max(0,start-2*step),right=std::min(n,end+2*step);
        if(right-left>fs*85/1000)right=std::min(n,left+fs*28/1000);
        int mid=(left+right)/2;
        int shift=int(std::round(double(mid)*(m-n)/n));
        if(left<minGap||left+shift<minGap){left=0;shift=0;}
        else if(n-right<minGap||m-right-shift<minGap){right=n;shift=m-n;}
        int inGap=left-prevIn,outGap=left+shift-prevOut;
        auto safe=[&](int a,int b){
            return (a==0&&b==0)||(std::min(a,b)>=minGap&&a*3>=b&&b*3>=a);
        };
        if(!safe(inGap,outGap)||!safe(n-right,m-right-shift))return;
        islands.push_back({left,left+shift,right-left});
        prevIn=right;prevOut=right+shift;
    };
    for(int i=0;i<n;i+=step){
        double power=0,difference=0;
        int stop=std::min(n,i+step);
        for(int k=std::max(i,lag);k<stop;++k){
            double v=input[k],d=v-input[k-lag];power+=v*v;difference+=d*d;
        }
        if(power>step*1e-8&&difference>power*.42){
            if(start<0)start=i;
            end=stop;
        }else if(start>=0&&i-end>=step*4){
            protect();start=-1;
        }
    }
    if(start>=0)protect();
    return islands;
}

struct Anchor{int in,out;};
int warp(const PTCore& c,const PTNote* notes,int count,Samples& audio,Samples& curve){
    std::vector<Anchor> nodes{{0,0}};
    bool changed=false;
    auto add=[&](int a,int b){
        if(a<0||a>int(curve.size())||b<0||b>int(curve.size()))return false;
        auto [l,r]=nodes.back();
        if(a==l)return b==r;
        if(a<=l||b<=r)return false;
        nodes.push_back({a,b});changed|=a!=b;return true;
    };
    for(int i=0;i<count;++i){
        auto& t=notes[i];
        if(!add(t.begin,t.left)||!add(t.end,t.right))return PT_TIME;
    }
    if(!add(int(curve.size()),int(curve.size())))return PT_TIME;
    if(!changed)return PT_OK;
    Samples stretched(audio.size()),line(curve.size());
    auto sample=[&](int f){return std::min(int(audio.size()),int(std::lround(f*(c.rate/200.))));};
    for(size_t i=1;i<nodes.size();++i){
        auto [a,b]=nodes[i-1];auto [u,v]=nodes[i];
        int n=sample(u)-sample(a),m=sample(v)-sample(b);
        if((n==0)!=(m==0))return PT_TIME;
        if(n<=0||m<=0)continue;
        auto zones=attacks(c.input.data()+sample(a),n,m,c.rate);
        int in=0,out=0,frame=b;
        auto process=[&](int inEnd,int outEnd){
            if(outEnd==out)return;
            stretchSpan(audio.data()+sample(a)+in,inEnd-in,stretched.data()+sample(b)+out,outEnd-out,c.rate,c.legacy);
            while(frame<v){
                int position=sample(frame)-sample(b);
                if(position>=outEnd&&outEnd!=m)break;
                double original=in+double(position-out)*(inEnd-in)/(outEnd-out);
                int index=std::clamp(a+int(std::round(original*200/c.rate)),a,u-1);
                line[frame++]=curve[index];
            }
            in=inEnd;out=outEnd;
        };
        for(auto& region:zones){
            process(region.src,region.dst);
            process(region.src+region.len,region.dst+region.len);
        }
        process(n,m);
    }
    audio.swap(stretched);curve.swap(line);return PT_OK;
}
}
