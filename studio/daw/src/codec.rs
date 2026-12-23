use super::*;
use rubato::{FftFixedInOut, Resampler};
use std::{fs::File, io::Write, sync::Arc};
use symphonia::core::{audio::SampleBuffer, errors::Error, io::MediaSourceStream, probe::Hint};
pub fn resample(data: Vec<Frame>, rate: usize) -> Res<Vec<Frame>> {
    if rate == RATE {
        return Ok(data);
    }
    if !(8000..=384000).contains(&rate) {
        return Err("取樣率不支援".into());
    }
    let mut r = FftFixedInOut::<f32>::new(rate, RATE, 2048, 2)?;
    let delay = r.output_delay();
    let n = r.input_frames_next();
    let len = (data.len() * RATE + rate / 2) / rate;
    let mut dst = Vec::with_capacity(len + delay + r.output_frames_max());
    let mut channels = [vec![0.; n], vec![0.; n]];
    for i in 0.. {
        if dst.len() >= len + delay {
            break;
        }
        for j in 0..n {
            [channels[0][j], channels[1][j]] = data.get(i * n + j).copied().unwrap_or_default()
        }
        let buf = r.process(&channels, None)?;
        dst.extend((0..buf[0].len()).map(|k| [buf[0][k], buf[1][k]]));
    }
    dst.copy_within(delay..delay + len, 0);
    dst.truncate(len);
    Ok(dst)
}
pub fn decode(path: &Path) -> Res<Vec<Frame>> {
    if path
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("flac"))
    {
        let mut r = claxon::FlacReader::open(path)?;
        let info = r.streaminfo();
        let ch = info.channels as usize;
        let scale = 2f32.powi(info.bits_per_sample as i32 - 1);
        let mut frames = vec![];
        let mut samples = r.samples();
        while let Some(x) = samples.next() {
            let l = x? as f32 / scale;
            let right = if ch > 1 {
                samples.next().ok_or("FLAC 不完整")?? as f32 / scale
            } else {
                l
            };
            for _ in 2..ch {
                samples.next().ok_or("FLAC 不完整")??;
            }
            frames.push([l, right]);
        }
        if frames.is_empty() || info.samples.is_some_and(|n| n != frames.len() as u64) {
            return Err("FLAC 樣本數不符，請檢查檔案是否完整".into());
        }
        return resample(frames, info.sample_rate as usize);
    }
    let mut hint = Hint::new();
    if let Some(ext) = path.extension() {
        hint.with_extension(&ext.to_string_lossy());
    }
    let src = MediaSourceStream::new(Box::new(File::open(path)?), Default::default());
    let mut fmt = symphonia::default::get_probe()
        .format(
            &hint,
            src,
            &symphonia::core::formats::FormatOptions {
                enable_gapless: true,
                ..Default::default()
            },
            &Default::default(),
        )?
        .format;
    let track = fmt.default_track().ok_or("沒有音軌")?;
    let id = track.id;
    let mut dec =
        symphonia::default::get_codecs().make(&track.codec_params, &Default::default())?;
    let mut rate = 0;
    let mut frames = vec![];
    loop {
        let packet = match fmt.next_packet() {
            Ok(p) => p,
            Err(Error::IoError(e)) if e.kind() == std::io::ErrorKind::UnexpectedEof => break,
            Err(e) => return Err(e.into()),
        };
        if packet.track_id() != id {
            continue;
        }
        let a = dec.decode(&packet)?;
        let spec = *a.spec();
        rate = spec.rate as usize;
        let mut b = SampleBuffer::<f32>::new(a.capacity() as u64, spec);
        b.copy_interleaved_ref(a);
        for x in b.samples().chunks_exact(spec.channels.count()) {
            let f = [x[0], *x.get(1).unwrap_or(&x[0])];
            if !f.iter().all(|v| v.is_finite()) {
                return Err("音檔包含無效樣本".into());
            }
            frames.push(f);
        }
    }
    if frames.is_empty() {
        return Err("音檔沒有內容".into());
    }
    resample(frames, rate)
}
pub fn store(dir: &Path, data: &[Frame]) -> Res<(String, Arc<Audio>)> {
    let key = media::id();
    let path = dir.join(&key);
    let mut f = File::create(&path)?;
    media::write(&mut f, data)?;
    f.sync_all()?;
    drop(f);
    Ok((key, Arc::new(Audio::new(media::Mapping::open(&path)?))))
}
pub fn mix(song: &Song, pool: &Pool, tap: usize) -> Res<Vec<Frame>> {
    let mut g = Graph::new(song, pool)?;
    g.tap = tap;
    let mut a = vec![[0.; 2]; song.len()];
    let mut pos = g.prime(0);
    for b in a.chunks_mut(BLOCK) {
        g.render(pos, b);
        pos += b.len()
    }
    if g.plugin_error {
        return Err("VST3 處理失敗，已取消匯出".into());
    }
    Ok(a)
}
pub fn measure(a: &[Frame]) -> Res<(f64, f64)> {
    use ebur128::{EbuR128, Mode};
    let mut m = EbuR128::new(2, RATE as u32, Mode::I | Mode::TRUE_PEAK)?;
    m.add_frames_f32(a.as_flattened())?;
    Ok((m.loudness_global()?, m.true_peak(0)?.max(m.true_peak(1)?)))
}
pub fn export(song: &Song, pool: &Pool, path: &Path, tap: usize, youtube: bool) -> Res<String> {
    export_rate(song,pool,path,tap,youtube,320)
}
pub fn export_rate(song:&Song,pool:&Pool,path:&Path,tap:usize,youtube:bool,rate:u16)->Res<String>{
    let mut a = mix(song, pool, tap)?;
    if a.is_empty() {
        return Err("沒有可匯出的片段".into());
    }
    let (l, p) = measure(&a)?;
    let db = if youtube {
        (if l.is_finite() { -14. - l } else { 0. }).min(-1. - 20. * p.log10())
    } else {
        0.
    };
    let scale = gain(db as f32);
    for v in a.as_flattened_mut() {
        *v = (*v * scale).clamp(-1., 1.)
    }
    let (l, p) = measure(&a)?;
    save_output(path, |file| {
        if path.extension().is_some_and(|e|e.eq_ignore_ascii_case("mp3")){
            return mp3::encode(file,&a,&path.file_stem().unwrap_or_default().to_string_lossy(),rate)
        }
        let sample = |v: f32| (v * 8388608.).round().clamp(-8388608., 8388607.) as i32;
        if path
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("flac"))
        {
            use flacenc::{bitsink::ByteSink, component::BitRepr, error::Verify};
            let data: Vec<_> = a.as_flattened().iter().copied().map(sample).collect();
            drop(a);
            let cfg = flacenc::config::Encoder::default()
                .into_verified()
                .map_err(|_| "FLAC 設定錯誤")?;
            let source = flacenc::source::MemSource::from_samples(&data, 2, 24, RATE);
            let stream = flacenc::encode_with_fixed_block_size(&cfg, source, cfg.block_size)
                .map_err(|_| "FLAC 編碼失敗")?;
            let mut sink = ByteSink::new();
            stream.write(&mut sink).map_err(|_| "FLAC 寫入失敗")?;
            file.write_all(sink.as_slice())?;
        } else {
            let mut w = hound::WavWriter::new(
                std::io::BufWriter::new(file),
                hound::WavSpec {
                    channels: 2,
                    sample_rate: RATE as u32,
                    bits_per_sample: 24,
                    sample_format: hound::SampleFormat::Int,
                },
            )?;
            for v in a.as_flattened() {
                w.write_sample(sample(*v))?
            }
            w.finalize()?;
        }
        Ok(())
    })?;
    Ok(format!("已匯出　{l:.1} LUFS　{:.1} dBTP", 20. * p.log10()))
}

// 同目錄完成編碼與同步後才取代舊成品，不碰同名的其他暫存檔。
fn save_output(path: &Path, encode: impl FnOnce(&mut File) -> Res<()>) -> Res<()> {
    let tmp = path.with_file_name(format!("{}.writing", media::id()));
    let mut file = File::create_new(&tmp)?;
    let encoded = encode(&mut file).and_then(|_| Ok(file.sync_all()?));
    drop(file);
    let result = encoded.and_then(|_| media::replace(&tmp, path));
    if result.is_err() {
        let _ = std::fs::remove_file(tmp);
    }
    result
}

pub fn offline_decode(input: &Path, output: &Path) -> Res<()> {
    let frames = decode(input)?;
    let mut file = File::create_new(output)?;
    media::write(&mut file, &frames)?;
    file.sync_all()?;
    Ok(())
}

#[cfg(test)]
#[path = "acceptance.rs"]
mod acceptance;
