// SPDX-License-Identifier: AGPL-3.0-only
// Offline fixture for quality.py. Run only in an isolated scratch directory.
#include "pt.h"
#include <algorithm>
#include <cmath>
#include <cstring>
#include <fstream>
#include <iostream>
#include <memory>
#include <string>
#include <vector>
using Vec = std::vector<float>;
using Notes = std::vector<PTNote>;
#define CHECK(test) do { if(!(test)) {std::cerr << __LINE__ << ": " #test "\n";return 1;} } while(0)

int main(int argc,char** argv){
    CHECK(argc==2);
    int sr=std::stoi(argv[1]);
    std::ifstream f("input.raw",std::ios::binary|std::ios::ate);
    CHECK(f.good() && f.tellg()>0);
    int n=int(f.tellg())/4;
    Vec x(n),y(n);
    f.seekg(0);
    CHECK(f.read((char*)x.data(),n*4));
    std::unique_ptr<PTCore,decltype(&pt_destroy)> owner(pt_create(PT_ABI),pt_destroy);
    auto p=owner.get();
    CHECK(pt_prepare(p,sr)==PT_OK && pt_analyze(p,x.data(),n)==PT_OK);
    Notes original(pt_notes(p),pt_notes(p)+pt_count(p));
    auto render=[&](const Notes& notes){
        int rc=pt_render(p,notes.data(),int(notes.size()));
        if(rc)return rc;
        for(int i=0;i<n;i+=173)
            if(pt_process(p,i,y.data()+i,std::min(173,n-i)))return int(PT_INVALID);
        return int(PT_OK);
    };
    auto save=[](std::string name,const float* data,int len){
        return bool(std::ofstream(name,std::ios::binary).write((const char*)data,len*4));
    };
    auto capture=[&](std::string tag){
        return std::all_of(y.begin(),y.end(),[](float u){return std::isfinite(u);})
            && save(tag+".raw",y.data(),n) && save(tag+".hz",pt_curve(p),pt_frames(p));
    };
    CHECK(render(original)==PT_OK && !std::memcmp(x.data(),y.data(),4*n));
    CHECK(save("source.hz",pt_f0(p),pt_frames(p)));
    std::ofstream meta("notes.txt");
    for(auto& t:original)meta<<t.begin<<" "<<t.end<<" "<<t.center<<"\n";
    for(int d:{-24,-12,-7,-5,-4,-3,-2,-1,1,2,3,4,5,7,12,24,0}){
        auto notes=original;
        for(auto& t:notes){
            if(d)t.target+=float(d);
            else{t.target=std::round(t.center);t.flat=1;}
        }
        int rc=render(notes);
        CHECK(rc==PT_OK);
        CHECK(capture(std::to_string(d)));
    }
    auto t=*std::max_element(original.begin(),original.end(),[](auto& a,auto& b){
        return a.end-a.begin<b.end-b.begin;
    });
    t.target+=1;
    auto mixed=original;
    for(auto& m:mixed)if(m.begin==t.begin)m=t;
    CHECK(render(mixed)==PT_OK);
    int l=int(t.begin*sr/200.),r=std::min(n,int(t.end*sr/200.));
    CHECK(!std::memcmp(x.data(),y.data(),l*4));
    CHECK(!std::memcmp(x.data()+r,y.data()+r,(n-r)*4));
    t.target=t.center;
    if(t.end-t.begin<8)return 0;
    for(int percent:{80,90,110,125}){
        t.right=t.begin+int(std::round((t.end-t.begin)*percent*.01));
        if(pt_frames(p)-t.end<2*std::abs(t.right-t.end)+6)continue;
        CHECK(render({t})==PT_OK && capture("w"+std::to_string(percent)));
    }
    return 0;
}
