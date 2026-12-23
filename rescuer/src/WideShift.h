// SPDX-License-Identifier: AGPL-3.0-only
#pragma once

// With octave drops, shifted grains can no longer overlap and the source
// fundamental can dominate. Resample the *envelope* in Hz at harmonics of
// the requested frequency. Integrate that frequency continuously across
// frames, independently of the minimum F0 accepted by WORLD Synthesis.
struct HarmonicTable {
    static constexpr int size=2048;
    InverseRealFFT inverse{};
    HarmonicTable(){InitializeInverseRealFFT(size,&inverse);}
    ~HarmonicTable(){DestroyInverseRealFFT(&inverse);}
    HarmonicTable(const HarmonicTable&)=delete;
    HarmonicTable& operator=(const HarmonicTable&)=delete;

    void make(const double* envelope,int fft,int fs,double f0,Samples& table){
        auto bins=inverse.spectrum;
        double power=0;
        for(int j=0;j<=size/2;++j)bins[j][0]=bins[j][1]=0;
        const int last=std::min(size/2-1,int(.47*fs/f0));
        for(int h=1;h<=last;++h){
            double pos=h*f0*fft/fs;
            int i=int(pos);
            double e=std::max(0.,envelope[i]+(pos-i)*(envelope[i+1]-envelope[i]));
            // A constant phase per harmonic prevents a frame boundary from
            // resetting the glottal phase. Spread the peaks at very low F0.
            double phase=std::numbers::pi*.38196601125*(h-1)*(h-1);
            bins[h][0]=std::sqrt(e)*std::cos(phase);
            bins[h][1]=std::sqrt(e)*std::sin(phase);
            power+=e;
        }
        // Preserve periodicity for a sparse spectrum, e.g. a pure tone
        // lowered by one octave, with no measurable first harmonic.
        double base=std::max({bins[1][0],std::sqrt(power)*.24,1e-10});
        power+=base*base-bins[1][0]*bins[1][0];
        bins[1][0]=base;
        fft_execute(inverse.inverse_fft);
        double scale=1/std::sqrt(2*power);
        for(int k=0;k<size;++k)table[k]=float(inverse.waveform[k]*scale);
        table[size]=table[0];
    }
};

void spectralShift(const PTCore& c,const Samples& target,int a,int b,int first,int last,Samples& out){
    const int fs=c.rate;
    const double hop=fs/200.;
    const int pad=fs/20;
    int begin=std::max(0,first-pad),end=std::min(int(c.input.size()),last+pad);
    std::vector<double> source(c.input.begin()+begin,c.input.begin()+end);
    CheapTrickOption opt;
    InitializeCheapTrickOption(fs,&opt);
    opt.f0_floor=60;
    opt.fft_size=GetFFTSizeForCheapTrick(fs,&opt);
    const int width=opt.fft_size/2+1;
    const int batch=std::min(64,b-a+1);
    std::vector<double> spectra(width*batch),times(batch),pitch(batch);
    std::vector<double*> records(batch);
    for(int i=0;i<batch;++i)records[i]=spectra.data()+i*width;
    HarmonicTable transform;
    Samples prev(HarmonicTable::size+1),next(prev.size());
    double phase=0;
    int position=first;
    for(int frame=a;frame<=b;frame+=batch){
        int count=std::min(batch,b-frame+1);
        for(int i=0;i<count;++i){
            int k=std::min(frame+i,b-1);
            times[i]=(k*hop-begin)/fs;
            pitch[i]=c.f0[k];
        }
        CheapTrick(source.data(),int(source.size()),fs,times.data(),pitch.data(),count,&opt,records.data());
        for(int j=0;j<count;++j){
            int k=frame+j;
            double f=target[std::min(k,b-1)];
            transform.make(records[j],opt.fft_size,fs,f,next);
            if(k>a){
                int stop=std::min(last,int(k*hop));
                double fprev=target[k-1];
                for(;position<stop;++position){
                    double u=std::clamp(position/hop-(k-1),0.,1.);
                    double x=phase*HarmonicTable::size;
                    float v=interp(prev,x);
                    out[position-first]=v+float(u)*(interp(next,x)-v);
                    phase+=(fprev+u*(f-fprev))/fs;
                    phase-=std::floor(phase);
                }
            }
            prev.swap(next);
        }
    }
}
