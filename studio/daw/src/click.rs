// Adapted from Xirius a28191d, Copyright (c) 2026 The Xirius Authors. MIT, licenses/Xirius-MIT.txt
//! The metronome (REC-003, ENG-035, ENG-036): a short tone on every beat while the transport
//! plays. It is added to what goes to the device only, after the master was metered and tapped,
//! so it is in neither the master nor an export. A silent output stays silent.
//!
//! The control side works out where the beats fall from the song's tempo and sends a [`Click`]
//! with [`crate::Command::SetClick`]; the audio thread only looks them up and plays them.

/// Where the beats fall, and how loud the click is.
pub struct Click {
    /// Frames from the start of the song of the beats, in order, and each one's place in its bar
    /// (0 is the downbeat).
    beats: Vec<(u64, u32)>,
    /// After the last beat in the list, a beat every this many frames.
    every: f64,
    per_bar: u32,
    gain: f32,
    /// Phase steps per frame of the two tones (downbeat, other beats).
    step: [f32; 2],
    /// The decay per frame and the length of one click, in frames.
    decay: f32,
    len: u32,
    voice: Voice,
}

#[derive(Clone, Copy, Default)]
struct Voice {
    /// Frames left of the click that sounds; 0 when none does.
    left: u32,
    t: u32,
    env: f32,
    step: f32,
}

impl Click {
    /// `beats` as above (sorted here); past the last one, `every` frames apart with `per_bar`
    /// beats in a bar. `gain` is linear.
    pub fn new(
        sample_rate: f64,
        mut beats: Vec<(u64, u32)>,
        every: f64,
        per_bar: u32,
        gain: f32,
    ) -> Click {
        beats.sort_by_key(|b| b.0);
        let len = (sample_rate * 0.035).round().max(1.0) as u32;
        Click {
            beats,
            every: every.max(1.0),
            per_bar: per_bar.max(1),
            gain,
            step: [(1760.0 / sample_rate) as f32, (1320.0 / sample_rate) as f32],
            // Down to about -60 dB over the click.
            decay: (-6.9 / f64::from(len)).exp() as f32,
            len,
            voice: Voice::default(),
        }
    }

    /// The last beat in the list (index and frame); beat 0 at frame 0 when there is none.
    fn last(&self) -> (usize, u64, u32) {
        match self.beats.last() {
            Some(&(frame, place)) => (self.beats.len() - 1, frame, place),
            None => (0, 0, 0),
        }
    }

    /// Beat `i`: its frame and its place in the bar.
    fn beat(&self, i: usize) -> (u64, u32) {
        if let Some(b) = self.beats.get(i) {
            return *b;
        }
        let (from, last, place) = self.last();
        let k = (i - from) as u64;
        let frame = last + (k as f64 * self.every).round() as u64;
        (
            frame,
            ((u64::from(place) + k) % u64::from(self.per_bar)) as u32,
        )
    }

    /// The first beat at or after `frame`.
    fn first_from(&self, frame: u64) -> usize {
        let (from, last, _) = self.last();
        if frame <= last {
            return self.beats.partition_point(|b| b.0 < frame);
        }
        let mut i = from + ((frame - last) as f64 / self.every).ceil() as usize;
        // The rounding in `beat` may put a beat a frame either side.
        while i > from && self.beat(i - 1).0 >= frame {
            i -= 1;
        }
        while self.beat(i).0 < frame {
            i += 1;
        }
        i
    }

    /// Adds the click of the song frames `at..at + out.len()` to `out`. Allocates nothing.
    pub fn render(&mut self, out: &mut [f32], at: u64) {
        let n = out.len();
        let mut next = self.first_from(at);
        let mut i = 0;
        while i < n {
            let (frame, place) = self.beat(next);
            let until = ((frame - at) as usize).clamp(i, n);
            self.sound(&mut out[i..until]);
            if until >= n {
                break;
            }
            self.voice = Voice {
                left: self.len,
                t: 0,
                env: self.gain,
                step: self.step[usize::from(place != 0)],
            };
            i = until;
            next += 1;
        }
    }

    /// The click that sounds, into `out`, for as long as it lasts.
    fn sound(&mut self, out: &mut [f32]) {
        let v = &mut self.voice;
        for s in out.iter_mut() {
            if v.left == 0 {
                return;
            }
            let phase = (v.t as f32 * v.step).fract();
            *s += (phase * std::f32::consts::TAU).sin() * v.env;
            v.env *= self.decay;
            v.t += 1;
            v.left -= 1;
        }
    }
}
