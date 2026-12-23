// SPDX-License-Identifier: AGPL-3.0-only
// Processor 私有方法。所有配置、WORLD 與狀態讀寫都在 processBlock 以外。
static int framesFor(int n,int sr){return int(int64_t(n)*200/sr)+1;}
static int frameAt(int n,int sr){return int(std::lround(n*200./sr));}
static void check(int rc){if(rc)throw rc;}
static void validate(bool ok){if(!ok)throw int(PT_INVALID);}
static Engine cached(const Clip& c){
    Engine e(pt_create(PT_ABI),pt_destroy);
    check(pt_prepare(e.get(),c.rate));
    check(pt_cached(e.get(),c.raw.data(),int(c.raw.size()),c.f0.data(),int(c.f0.size())));
    return e;
}
Notes detect(Clip& c){
    const int n=int(c.raw.size()),sr=c.rate,frames=framesFor(n,sr);
    c.f0.resize(frames);
    // 兩側保留 250 ms 的分析環境，只拼接中間的 F0，再跨窗分音。
    for(int a=0;a<n;){
        if(quit)throw int(PT_INVALID);
        int b=std::min(n,a+12*sr),pad=int(std::round(.25*sr));
        if(n-b<sr/2)b=n;
        int l=std::max(0,a-pad),r=std::min(n,b+pad);
        Engine e(pt_create(PT_ABI),pt_destroy);
        check(pt_prepare(e.get(),sr));
        int rc=pt_analyze(e.get(),c.raw.data()+l,r-l);
        if(rc!=PT_NO_VOICE)check(rc);
        int first=frameAt(a,sr),last=b==n?frames:frameAt(b,sr);
        int offset=frameAt(a-l,sr);
        for(int k=first;k<last;++k)c.f0[k]=pt_f0(e.get())[std::min(pt_frames(e.get())-1,k-first+offset)];
        a=b;analysis=int(85LL*a/n);
    }
    auto e=cached(c);
    if(!pt_count(e.get()))return {};
    return Notes(pt_notes(e.get()),pt_notes(e.get())+pt_count(e.get()));
}
std::shared_ptr<Mix> fresh(std::shared_ptr<const Clip> c,Notes notes){
    auto m=std::make_shared<Mix>();m->clip=c;m->notes=std::move(notes);
    m->curve=c->f0;m->serial=++nextSerial;
    m->result=std::shared_ptr<const Audio>(c,&c->raw);
    return m;
}
std::shared_ptr<Mix> synthesize(std::shared_ptr<const Clip> c,const Notes& notes){
    auto m=fresh(c,notes);
    if(notes.empty())return m;
    auto e=cached(*c);
    check(pt_render(e.get(),notes.data(),int(notes.size())));
    m->curve.assign(pt_curve(e.get()),pt_curve(e.get())+pt_frames(e.get()));
    auto y=std::make_shared<Audio>(c->raw.size());
    check(pt_process(e.get(),0,y->data(),int(y->size())));
    m->changed=*y!=c->raw;
    if(m->changed)m->result=y;
    return m;
}
static void shift(PTNote& t,int delta){
    t.begin+=delta;t.end+=delta;t.left+=delta;t.right+=delta;
}
// 以實際輸出時間剪開跨界音符，依原伸縮比例換回來源位置。保留所有音高與調整欄位。
static void retain(Notes& out,PTNote t,int a,int b){
    int l=std::max(t.left,a),r=std::min(t.right,b);
    if(l>=r)return;
    if(l==t.left&&r==t.right&&t.begin>=a&&t.end<=b){out.push_back(t);return;}
    auto source=[&](int pos){return t.begin+int(std::lround((pos-t.left)*double(t.end-t.begin)/(t.right-t.left)));};
    int begin=source(l),end=source(r);
    if(begin<a||end>b||begin>=end){begin=l;end=r;}
    t.begin=begin;t.end=end;t.left=l;t.right=r;
    out.push_back(t);
}
static void remember(std::vector<Snapshot>& list,Snapshot s){
    if(!s)return;
    list.push_back(std::move(s));
    // 長歌保留至少上一版，避免 100 份完整 96 kHz 音訊常駐。
    size_t budget=0;
    for(size_t i=list.size();i-->0;){
        auto& v=*list[i];budget+=v.clip->raw.size()*sizeof(float)*(v.changed?2:1);
        if(i+1<list.size()&&(budget>512ull*1024*1024||list.size()-i>100)){
            list.erase(list.begin(),list.begin()+i+1);break;
        }
    }
}
void commitCapture() try {
    auto captured=std::move(sealed);
    if(filled<recordRate/10){error=PT_INVALID;return;}
    analysis=0;
    auto part=std::make_shared<Clip>();
    const float* src=captured?captured.get():buffer.get();
    part->raw.assign(src,src+filled);
    part->rate=recordRate;part->start=origin;part->regions={{0,filled}};
    auto notes=detect(*part);
    int root=key.load(),scale=mode.load();
    if(!mix&&notes.size()>=4){
        int inferred=pt_detect_key(notes.data(),int(notes.size()));
        if(inferred>=0){root=inferred%12;scale=1+inferred/12;}
    }
    bool tune=automatic->get()&&!notes.empty();
    auto originalNotes=notes;
    if(tune)for(auto& t:notes){t.target=pt_snap(t.center,root,scale);t.strength=.8f;}
    auto added=tune?synthesize(part,notes):fresh(part,notes);
    analysis=92;
    if(!mix){
        part->overview();
        if(tune)remember(undo,fresh(part,std::move(originalNotes)));
        publish(added);key=root;mode=scale;
    }else{
        auto& before=*mix->clip;
        int sr=part->rate;
        validate(sr==before.rate);
        int delta=int(std::llround((origin-before.start)*sr));
        int old=std::max(0,-delta),at=std::max(0,delta),stop=at+filled;
        int n=std::max(stop,old+int(before.raw.size()));
        validate(n<=sr*600);
        auto c=std::make_shared<Clip>();c->rate=sr;c->start=std::min(origin,before.start);
        c->raw.resize(n);c->f0.resize(framesFor(n,sr));
        std::copy(before.raw.begin(),before.raw.end(),c->raw.begin()+old);
        std::copy(part->raw.begin(),part->raw.end(),c->raw.begin()+at);
        for(auto [a,b]:before.regions)c->regions.emplace_back(a+old,b+old);
        c->regions.emplace_back(at,stop);
        std::sort(c->regions.begin(),c->regions.end());
        size_t count=0;
        for(auto r:c->regions){
            if(count&&r.first<=c->regions[count-1].second)
                c->regions[count-1].second=std::max(r.second,c->regions[count-1].second);
            else c->regions[count++]=r;
        }
        c->regions.resize(count);
        int off=frameAt(old,sr),a=frameAt(at,sr),end=int(c->f0.size());
        int b=stop==n?end:frameAt(stop,sr);
        auto join=[&](Audio& dst,const Audio& left,const Audio& right){
            std::copy_n(left.begin(),std::min(int(left.size()),end-off),dst.begin()+off);
            std::copy_n(right.begin(),std::min(int(right.size()),b-a),dst.begin()+a);
        };
        join(c->f0,before.f0,part->f0);
        Notes merged;
        for(auto t:mix->notes){shift(t,off);retain(merged,t,0,a);}
        for(auto t:notes){shift(t,a);retain(merged,t,a,b);}
        for(auto t:mix->notes){shift(t,off);retain(merged,t,b,end);}
        // 延伸在分隔線外的拉伸來源以輸出格作錨點，避免新舊音符的來源順序反轉。
        for(size_t i=0;i<merged.size();++i){
            auto& t=merged[i];
            if(i&&((merged[i-1].end>=t.begin)!=(merged[i-1].right==t.left)||merged[i-1].end>t.begin)){
                merged[i-1].end=merged[i-1].right;t.begin=t.left;
            }
        }
        auto next=fresh(c,std::move(merged));
        join(next->curve,mix->curve,added->curve);
        auto result=std::make_shared<Audio>(n);
        std::copy(mix->result->begin(),mix->result->end(),result->begin()+old);
        std::copy(added->result->begin(),added->result->end(),result->begin()+at);
        // 淡化完全落在新錄範圍內。只有兩側都有舊訊號時才取用舊資料。
        const int fade=sr/100;
        for(auto [l,r]:before.regions){
            for(int edge:{at,stop})if(l+old<edge&&edge<r+old){
                for(int i=0;i<fade;++i){
                    int k=edge==at?at+i:stop-1-i;
                    if(k<l+old||k>=r+old)break;
                    float w=float(i)/(fade-1);w=w*w*(3-2*w);
                    float v=(*mix->result)[k-old];
                    (*result)[k]=v+w*((*result)[k]-v);
                }
            }
        }
        next->changed=*result!=c->raw;
        if(next->changed)next->result=result;
        c->overview();remember(undo,mix);publish(next);
    }
    loop=false;redo.clear();analysis=100;error=mix->notes.empty()?PT_NO_VOICE:PT_OK;
} catch(int rc){error=rc;} catch(...){error=PT_MEMORY;}
void render(const Notes& changes,int kind) try {
    if(kind==2){
        // 分割及合併只改編輯邊界。沿用現有聲音和曲線，避免重新啟動移調或時間伸縮。
        auto next=std::make_shared<Mix>(*mix);
        next->notes=changes;next->serial=++nextSerial;
        next->previous.reset();next->prior=0;
        remember(undo,mix);redo.clear();publish(next);
    }else if(kind){
        auto& from=kind<0?undo:redo;
        if(from.empty()){error=7;return;}
        remember(kind<0?redo:undo,mix);
        auto next=from.back();from.pop_back();loop=false;publish(next);
    }else{
        analysis=10;
        auto next=synthesize(mix->clip,changes);
        analysis=100;
        if(mix->changed&&next->changed){next->previous=mix->result;next->prior=mix->serial;}
        remember(undo,mix);redo.clear();publish(next);
    }
} catch(int rc){error=rc;}
#include "SongState.h"
