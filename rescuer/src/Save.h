#pragma once
#include <juce_audio_formats/juce_audio_formats.h>
namespace pt {
inline bool saveWav(const juce::File& file,int rate,const float* audio,int count){
    using namespace juce;
    TemporaryFile temp(file);
    std::unique_ptr<OutputStream> stream=temp.getFile().createOutputStream();
    if(!stream)return false;
    auto opts=AudioFormatWriterOptions().withSampleRate(rate).withNumChannels(1).withBitsPerSample(24);
    auto writer=WavAudioFormat().createWriterFor(stream,opts);
    const float* samples[]={audio,nullptr};
    bool success=writer&&writer->writeFromFloatArrays(samples,1,count)&&writer->flush();
    writer.reset();
    return success&&temp.overwriteTargetFileWithTemporary();
}
}
