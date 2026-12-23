// SPDX-License-Identifier: AGPL-3.0-only
// v3 保留 v2 的原音、音符欄位順序，附加有效範圍、音高快取與有變動的輸出頁。
static void saveCache(MemoryOutputStream& out,const Mix& m){
    const auto& c=*m.clip;
    out.writeInt(int(c.regions.size()));
    for(auto [a,b]:c.regions){out.writeInt(a);out.writeInt(b);}
    out.write(c.f0.data(),4*c.f0.size());
    out.write(m.curve.data(),4*m.curve.size());
    if(m.changed)for(int i=0;i<int(c.raw.size());i+=2048){
        int n=std::min(2048,int(c.raw.size())-i);
        if(std::memcmp(c.raw.data()+i,m.result->data()+i,n*4)==0)continue;
        out.writeInt(i);out.write(m.result->data()+i,n*4);
    }
    out.writeInt(-1);
}
void loadCache(MemoryInputStream& in,int version,std::shared_ptr<Clip> c,Notes notes){
    const int n=int(c->raw.size()),frames=framesFor(n,c->rate);
    for(float x:c->raw)validate(std::isfinite(x)&&std::abs(x)<=64);
    int prev=0;
    for(auto& t:notes){
        validate(t.begin>=0&&t.begin<t.end&&t.end<=frames&&t.left>=prev&&t.left<t.right&&t.right<=frames);
        validate(t.center>=1&&t.center<=127&&t.target>=1&&t.target<=127&&t.flat>=0&&t.flat<=1&&
            t.vibrato>=0&&t.vibrato<=2&&t.drift>=0&&t.drift<=2&&t.strength>=0&&t.strength<=1&&
            t.speed>=0&&t.speed<=1&&t.transition>=0&&t.transition<=120);
        prev=t.right;
    }
    c->overview();
    if(version==2){
        validate(in.getNumBytesRemaining()==0&&!notes.empty());
        c->regions={{0,n}};
        Engine e(pt_create(PT_ABI),pt_destroy);
        check(pt_prepare(e.get(),c->rate));check(pt_analyze(e.get(),c->raw.data(),n));
        c->f0.assign(pt_f0(e.get()),pt_f0(e.get())+pt_frames(e.get()));
        publish(synthesize(c,notes));
    }else{
        int regions=in.readInt();validate(regions>0&&regions<=6001);
        prev=0;
        for(int i=0;i<regions;++i){
            int a=in.readInt(),b=in.readInt();
            validate(prev<=a&&a<b&&b<=n);c->regions.emplace_back(a,b);prev=b;
        }
        validate(in.getNumBytesRemaining()>=8LL*frames+4);
        c->f0.resize(frames);in.read(c->f0.data(),4*frames);
        for(float f:c->f0)validate(!f||(f>=65&&f<=1050));
        auto m=fresh(c,std::move(notes));
        in.read(m->curve.data(),4*frames);
        for(float f:m->curve)validate(f>=0&&f<=48000);
        std::shared_ptr<Audio> wet;
        prev=0;
        for(;;){
            validate(in.getNumBytesRemaining()>=4);
            int k=in.readInt();if(k==-1)break;
            validate(k>=prev&&k<n&&k%2048==0);
            int size=std::min(2048,n-k);validate(in.getNumBytesRemaining()>=4LL*size);
            if(!wet)wet=std::make_shared<Audio>(c->raw);
            in.read(wet->data()+k,4*size);
            for(int j=k;j<k+size;++j)validate(std::isfinite((*wet)[j]));
            prev=k+size;
        }
        validate(!in.getNumBytesRemaining());
        if(wet){m->result=wet;m->changed=true;}
        // V3 把當時的合成結果一起存入工程。僅在舊演算法可精確還原時更新，
        // 分段補錄、外部匯入、非一致的快取以使用者儲存的聲音為準。
        if(version==3&&wet&&!m->notes.empty()&&c->regions.size()==1){
            auto e=cached(*c);
            if(pt_render_v3(e.get(),m->notes.data(),int(m->notes.size()))==PT_OK){
                Audio old(n);check(pt_process(e.get(),0,old.data(),n));
                if(old==*wet)m=synthesize(c,m->notes);
            }
        }
        publish(m);
    }
    error=0;
}
