#include "pt.h"
#include "AutoTunePitchShifter.h"
#include <cmath>
#include <vector>
#include <fstream>
#include <iostream>
#include <string>
#include <memory>
#include <stdexcept>
using Vec=std::vector<float>;
void save(const std::string& path,const Vec& v){
    std::ofstream f(path,std::ios::binary);
    if(!f.write((const char*)v.data(),v.size()*sizeof(float)))throw std::runtime_error("write");
}
#define REQUIRE(x) if(!(x)){std::cerr<<#x<<" line "<<__LINE__<<"\n";return 1;}
int main(int argc,char** argv){
    REQUIRE(argc==5);
    const int rate=std::stoi(argv[1]);
    std::string base=argv[2];
    std::ifstream f(base+".raw",std::ios::binary|std::ios::ate);
    REQUIRE(f.good());
    Vec x(size_t(f.tellg())/4); f.seekg(0); f.read((char*)x.data(),x.size()*4);
    int n=int(x.size());
    std::unique_ptr<PTCore,decltype(&pt_destroy)> own(pt_create(PT_ABI),pt_destroy);
    auto p=own.get();
    REQUIRE(pt_prepare(p,rate)==0);
    REQUIRE(pt_analyze(p,x.data(),n)==PT_OK);
    int frames=pt_frames(p);
    Vec src(pt_f0(p),pt_f0(p)+frames),y(n);
    std::vector<PTNote> notes(pt_notes(p),pt_notes(p)+pt_count(p));
    REQUIRE(pt_render(p,notes.data(),int(notes.size()))==PT_OK);
    REQUIRE(!pt_process(p,0,y.data(),n)&&x==y);
    REQUIRE(pt_process(p,-1,y.data(),n)==PT_INVALID);
    REQUIRE(pt_snap(61.2f,0,1)==62.f&&pt_snap(63.f,0,2)==63.f);
    PTNote bad=notes.front();bad.target=128;
    REQUIRE(pt_render(p,&bad,1)==PT_INVALID);
    REQUIRE(!pt_process(p,0,y.data(),n)&&x==y);
    std::ofstream ranges(base+".txt");
    for(auto& t:notes){
        t.target+=std::stof(argv[3]);
        if(std::stof(argv[4])!=0){
            t.target=std::stof(argv[4])<0?std::round(t.center):std::stof(argv[4]);t.flat=1;t.drift=1.8f;t.vibrato=1.9f;
        }
        ranges<<t.begin<<" "<<t.end<<" "<<t.center<<" "<<t.target<<"\n";
    }
    REQUIRE(!pt_render(p,notes.data(),int(notes.size())));
    for(int k=0;k<n;k+=173){REQUIRE(!pt_process(p,k,y.data()+k,std::min(n-k,173)));}
    Vec dst(pt_curve(p),pt_curve(p)+frames);
    for(auto s:y){REQUIRE(std::isfinite(s));}
    save(base+".inHz",src);save(base+".outHz",dst);save(base+".new",y);
    OpenTune::AutoTunePitchShifter upstream(rate);
    auto old=upstream.shiftChunk(x.data(),n,src.data(),dst.data(),frames,200.,0.,nullptr,0,nullptr,0,nullptr,0,std::stof(argv[4])!=0);
    REQUIRE(old.size()==y.size());save(base+".old",old);
    return 0;
}
