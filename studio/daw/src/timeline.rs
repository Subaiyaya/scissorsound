// Adapted from Xirius a28191d, Copyright (c) 2026 The Xirius Authors. MIT, licenses/Xirius-MIT.txt
use super::graph::Audio;
use std::sync::Arc;
pub struct Region {
    /// First frame on the timeline.
    pub start: u64,
    pub len: u64,
    /// Where in `data` the region starts.
    pub offset: u64,
    pub gain: f32,
    pub data: Arc<Audio>,
    /// Fades and the gain line over `gain`.
    pub shape: Shape,
}

/// A point of a region's gain line.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct EnvPoint {
    /// Frames from the start of the region.
    pub frame: u64,
    /// Linear gain.
    pub gain: f32,
}

/// What shapes a region's level besides its gain: a fade at each end and a gain line.
///
/// A fade's gain is `x^exp` where `x` runs from 0 (quiet end) to 1; `exp` 1 is a straight line and
/// 1/2 keeps the power of two crossing fades constant. The line moves in a straight line in dB
/// between points and holds before the first and after the last. With none of it the region is
/// mixed as plainly as before.
#[derive(Clone, Debug, PartialEq)]
pub struct Shape {
    pub lead_silence: u64,
    pub tail_silence: u64,
    pub fade_in: u64,
    pub fade_in_exp: f32,
    pub fade_out: u64,
    pub fade_out_exp: f32,
    /// Sorted by `frame`.
    pub envelope: Vec<EnvPoint>,
}

impl Default for Shape {
    fn default() -> Shape {
        Shape {
            lead_silence: 0,
            tail_silence: 0,
            fade_in: 0,
            fade_in_exp: 1.0,
            fade_out: 0,
            fade_out_exp: 1.0,
            envelope: Vec::new(),
        }
    }
}

impl Shape {
    pub fn is_plain(&self) -> bool {
        self.fade_in == 0 && self.fade_out == 0 && self.envelope.is_empty()
    }
}

fn fade(x: f32, exp: f32) -> f32 {
    if exp == 1.0 {
        x
    } else {
        x.powf(exp)
    }
}

/// Walks a gain line frame by frame: the gain steps by a constant ratio inside a segment, which is
/// a straight line in dB, and is worked out afresh at every segment start (and at every block).
struct EnvCursor<'a> {
    env: &'a [EnvPoint],
    until: u64,
    gain: f64,
    ratio: f64,
}

impl<'a> EnvCursor<'a> {
    fn new(env: &'a [EnvPoint]) -> EnvCursor<'a> {
        EnvCursor {
            env,
            until: 0,
            gain: 1.0,
            ratio: 1.0,
        }
    }

    fn seek(&mut self, f: u64) {
        let i = self.env.partition_point(|p| p.frame <= f);
        if i == 0 {
            self.gain = f64::from(self.env[0].gain);
            self.ratio = 1.0;
            self.until = self.env[0].frame;
        } else if i == self.env.len() {
            self.gain = f64::from(self.env[i - 1].gain);
            self.ratio = 1.0;
            self.until = u64::MAX;
        } else {
            let (a, b) = (self.env[i - 1], self.env[i]);
            let span = (b.frame - a.frame) as f64;
            let k = f64::from(b.gain) / f64::from(a.gain);
            self.gain = f64::from(a.gain) * k.powf((f - a.frame) as f64 / span);
            self.ratio = k.powf(1.0 / span);
            self.until = b.frame;
        }
    }

    fn at(&mut self, f: u64) -> f32 {
        if self.env.is_empty() {
            return 1.0;
        }
        if f >= self.until {
            self.seek(f);
        }
        let g = self.gain;
        self.gain *= self.ratio;
        g as f32
    }
}
pub struct Timeline(pub Vec<Region>);
impl Timeline {
    pub fn mix(&self, pos: u64, out: &mut [[f32; 2]]) {
        let end = pos + out.len() as u64;
        for r in &self.0 {
            let r_end = r.start + r.len;
            if r.start >= end || r_end <= pos {
                continue;
            }
            let from = pos.max(r.start);
            let to = end.min(r_end);
            let avail = r.data.samples.len() as u64;
            let sh = &r.shape;
            let plain = sh.is_plain();
            let mut env = EnvCursor::new(&sh.envelope);
            for frame in from..to {
                let src = r.offset + (frame - r.start);
                if src >= avail {
                    break;
                }
                let i = (frame - pos) as usize;
                let mut g = r.gain;
                if !plain {
                    let f = frame - r.start;
                    let to_end = r.len - f - 1;
                    if f < sh.lead_silence || to_end < sh.tail_silence {
                        continue;
                    }
                    let from = f - sh.lead_silence;
                    if from < sh.fade_in {
                        g *= fade(
                            if sh.fade_in == 1 {
                                0.5
                            } else {
                                from as f32 / (sh.fade_in - 1) as f32
                            },
                            sh.fade_in_exp,
                        );
                    }
                    let remaining = to_end - sh.tail_silence;
                    if remaining < sh.fade_out {
                        g *= fade(
                            if sh.fade_out == 1 {
                                0.5
                            } else {
                                remaining as f32 / (sh.fade_out - 1) as f32
                            },
                            sh.fade_out_exp,
                        );
                    }
                    g *= env.at(f);
                }
                out[i][0] += r.data.samples[src as usize][0] * g;
                out[i][1] += r.data.samples[src as usize][1] * g;
            }
        }
    }
}
