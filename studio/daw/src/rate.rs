//! 串流重新取樣只在工作執行緒執行。保留跨區塊相位並扣除濾波器延遲。
use super::*;
use rubato::{FftFixedInOut, Resampler};
pub struct Rate {
    fft: Option<FftFixedInOut<f32>>,
    input: Vec<Vec<f32>>,
    output: Vec<Vec<f32>>,
    used: usize,
    skip: usize,
    frames: usize,
    emitted: usize,
    src: usize,
    dst: usize,
}
impl Rate {
    pub fn new(src: usize, dst: usize) -> Res<Self> {
        let fft = if src != dst {
            Some(FftFixedInOut::<f32>::new(src, dst, 192, 2)?)
        } else {
            None
        };
        let mut s = Self {
            fft,
            input: vec![],
            output: vec![],
            used: 0,
            skip: 0,
            frames: 0,
            emitted: 0,
            src,
            dst,
        };
        if let Some(r) = &s.fft {
            s.input = r.input_buffer_allocate(true);
            s.output = r.output_buffer_allocate(true);
            s.skip = r.output_delay()
        }
        Ok(s)
    }
    pub fn reset(&mut self){
        if let Some(r)=&mut self.fft{r.reset();self.skip=r.output_delay();}
        self.used=0;self.frames=0;self.emitted=0;
    }
    pub fn convert(&mut self, data: &[Frame], finish: bool, result: &mut Vec<Frame>) -> Res<()> {
        result.clear();
        let Some(r) = &mut self.fft else {
            result.extend_from_slice(data);
            return Ok(());
        };
        self.frames += data.len();
        let limit = (self.frames * self.dst + self.src / 2) / self.src;
        let mut i = 0;
        while i < data.len() || finish && self.emitted < limit {
            let n = r.input_frames_next();
            let count = (n - self.used).min(data.len() - i);
            for j in 0..count {
                self.input[0][self.used + j] = data[i + j][0];
                self.input[1][self.used + j] = data[i + j][1]
            }
            i += count;
            self.used += count;
            if self.used < n && !finish {
                break;
            }
            for ch in &mut self.input {
                ch[self.used..n].fill(0.)
            }
            let (_, written) = r.process_into_buffer(&self.input, &mut self.output, None)?;
            let start = self.skip.min(written);
            self.skip -= start;
            let end = written.min(start + limit.saturating_sub(self.emitted));
            for j in start..end {
                result.push([self.output[0][j], self.output[1][j]])
            }
            self.emitted += end - start;
            self.used = 0;
        }
        Ok(())
    }
}
