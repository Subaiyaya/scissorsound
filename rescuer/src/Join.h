// SPDX-License-Identifier: AGPL-3.0-only
#pragma once
// 偵測交疊區的抵銷。相關度高的波形原樣接續，負相關先找相近的週期位置。
namespace pt {
inline float coherence(const float* a,const float* b,int n,int stride=1){
    double aa=1e-14,bb=1e-14,ab=0;
    for(int i=0;i<n;i+=stride){aa+=a[i]*a[i];bb+=b[i]*b[i];ab+=a[i]*b[i];}
    return float(2*ab/(aa+bb));
}
inline float bridge(float a,float b,float w,float corr){
    // 正規化兩路交叉能量，完全相同時維持單位增益。
    float power=1-2*w*(1-w)*(1-corr);
    float mix=a+w*(b-a);
    // 補償只使用現有峰值餘裕，保留輸入本身超過 0 dBFS 的樣本。
    float bound=std::max({.997f,std::abs(a),std::abs(b)});
    return std::clamp(mix/std::sqrt(std::max(.25f,power)),-bound,bound);
}
inline int bestLag(const float* dry,const float* wet,int count,int radius,int stride){
    float best=coherence(dry,wet,count,stride);
    if(best>.8f)return 0;
    int shift=0;
    for(int lag=-radius;lag<=radius;lag+=stride){
        float score=coherence(dry,wet+lag,count,stride)-.04f*std::abs(lag)/radius;
        if(score>best){shift=lag;best=score;}
    }
    return shift;
}
}
