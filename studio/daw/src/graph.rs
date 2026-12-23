use super::*;
use serde::{Deserialize, Serialize};
use std::{collections::HashMap, sync::Arc};

pub struct Audio {
    pub samples: crate::media::Mapping,
    peaks: Vec<Vec<[f32; 2]>>,
}
fn merge(x: Frame, y: Frame) -> Frame {
    [x[0].min(y[0]), x[1].max(y[1])]
}
impl Audio {
    pub fn new(samples: crate::media::Mapping) -> Self {
        let mut peaks = vec![samples
            .chunks(128)
            .map(|c| {
                c.iter()
                    .fold([0.; 2], |v, &[l, r]| merge(v, [l.min(r), l.max(r)]))
            })
            .collect::<Vec<_>>()];
        while peaks.last().unwrap().len() > 1 {
            let prev = peaks.last().unwrap();
            peaks.push(
                prev.chunks(4)
                    .map(|c| c.iter().copied().fold([0.; 2], merge))
                    .collect(),
            );
        }
        Self { samples, peaks }
    }
    pub fn range(&self, a: usize, b: usize) -> Frame {
        let b = b.min(self.samples.len());
        if b <= a {
            return [0.; 2];
        }
        let mut out = [0.; 2];
        let mut i = a;
        while i < b {
            if i % 128 != 0 || b - i < 128 {
                let [l, r] = self.samples[i];
                out = merge(out, [l.min(r), l.max(r)]);
                i += 1;
                continue;
            }
            let (mut k, mut step) = (0, 128);
            while step * 4 <= b - i && i % (step * 4) == 0 {
                k += 1;
                step *= 4
            }
            out = merge(out, self.peaks[k][i / step]);
            i += step;
        }
        out
    }
}
pub type Pool = HashMap<String, Arc<Audio>>;
#[derive(Clone, Serialize, Deserialize, Debug, PartialEq)]
pub struct Clip {
    pub file: String,
    pub at: usize,
    pub src: usize,
    pub len: usize,
    pub fade_in: usize,
    pub fade_out: usize,
    #[serde(default)]
    pub equal_power: bool,
    /// 0 表示使用完整重疊區。
    #[serde(default)]
    pub crossfade: usize,
}
impl Clip {
    pub fn end(&self) -> usize {
        self.at + self.len
    }
    pub fn part(&self, a: usize, b: usize) -> Self {
        let mut c = self.clone();
        c.src += a - self.at;
        c.at = a;
        c.len = b - a;
        if a != self.at {
            c.fade_in = 0
        }
        if b != self.end() {
            c.fade_out = 0
        }
        c
    }
}
#[derive(Clone, Serialize, Deserialize, Debug, PartialEq)]
pub struct Track {
    pub name: String,
    #[serde(default)]
    pub hidden: bool,
    #[serde(default)]
    pub color: Option<u32>,
    #[serde(default)]
    pub row: Option<usize>,
    pub db: f32,
    pub pan: f32,
    pub mute: bool,
    #[serde(default)]
    pub frozen: Option<(Vec<Clip>, Vec<Insert>)>,
    pub kind: Kind,
    pub solo: bool,
    pub arm: bool,
    #[serde(default)]
    pub input_channel: Option<usize>,
    pub monitor: bool,
    pub invert: bool,
    pub output: Option<usize>,
    pub sends: Vec<SendTo>,
    pub key: Option<usize>,
    pub fx: Vec<Insert>,
    pub curve: Vec<(usize, f32)>,
    pub clips: Vec<Clip>,
}
impl Track {
    pub fn new(name: String) -> Self {
        Self {
            name,
            hidden: false,
            color: None,
            row: None,
            db: 0.,
            pan: 0.,
            mute: false,
            frozen: None,
            kind: Kind::Audio,
            solo: false,
            arm: false,
            input_channel: None,
            monitor: false,
            invert: false,
            output: Some(MAIN),
            sends: vec![],
            key: None,
            fx: vec![],
            curve: vec![],
            clips: vec![],
        }
    }
    pub fn remove_range(&mut self, a: usize, b: usize) {
        let mut kept = vec![];
        for c in self.clips.drain(..) {
            if c.end() <= a || c.at >= b {
                kept.push(c);
                continue;
            }
            if c.at < a {
                kept.push(c.part(c.at, a))
            }
            if c.end() > b {
                kept.push(c.part(b, c.end()))
            }
        }
        self.clips = kept
    }
}
#[derive(Clone, Serialize, Deserialize, Debug, PartialEq)]
pub struct Song {
    pub version: u32,
    pub bpm: u32,
    pub marks: Vec<usize>,
    pub offset_ms: i32,
    pub tracks: Vec<Track>,
}
impl Default for Song {
    fn default() -> Self {
        Self {
            version: 1,
            bpm: 120,
            marks: vec![],
            offset_ms: 0,
            tracks: vec![
                Track::new("伴奏".into()),
                Track::new("精選人聲".into()),
                Track {
                    kind: Kind::Main,
                    output: None,
                    ..Track::new("主輸出".into())
                },
            ],
        }
    }
}
impl Song {
    pub fn track_rows(&self) -> Vec<usize> {
        let mut ids = (0..self.tracks.len())
            .filter(|&i| i != MAIN && !self.tracks[i].hidden)
            .collect::<Vec<_>>();
        ids.sort_by_key(|&i| self.tracks[i].row.unwrap_or(usize::MAX));
        ids
    }

    pub fn len(&self) -> usize {
        self.tracks
            .iter()
            .filter(|t| !t.mute)
            .flat_map(|t| &t.clips)
            .map(Clip::end)
            .max()
            .unwrap_or(0)
    }
    pub fn add(&mut self, file: String, len: usize, voice: bool, at: usize) -> usize {
        self.add_audio(file, len, voice, at, false)
    }
    pub fn add_audio(
        &mut self,
        file: String,
        len: usize,
        voice: bool,
        at: usize,
        new_track: bool,
    ) -> usize {
        let i = if voice || new_track || !self.tracks[0].clips.is_empty() {
            let i = self.tracks.len();
            self.tracks.push(Track::new(if voice {
                format!("人聲 {:02}", i - 2)
            } else {
                format!("音軌 {}", i + 1)
            }));
            i
        } else {
            0
        };
        self.tracks[i].hidden = false;
        let start = if voice {
            at as i64 - self.offset_ms as i64 * 48
        } else {
            at as i64
        };
        let src = ((-start).max(0) as usize).min(len);
        if len > src {
            self.tracks[i].clips.push(Clip {
                file,
                at: start.max(0) as usize,
                src,
                len: len - src,
                fade_in: 0,
                fade_out: 0,
                equal_power: false,
                crossfade: 0,
            })
        }
        i
    }
    pub fn comp(&mut self, t: usize, k: usize, a: usize, b: usize) -> bool {
        if t <= MAIN {
            return false;
        }
        let c = &self.tracks[t].clips[k];
        let (a, b) = (a.max(c.at), b.min(c.end()));
        if a >= b {
            return false;
        }
        let piece = c.part(a, b);
        self.tracks[1].remove_range(a, b);
        self.tracks[1].clips.push(piece);
        self.tracks[1].mute = false;
        self.tracks[1].hidden = false;
        self.tracks[t].mute = true;
        true
    }
}
pub const MAIN: usize = 2;
#[derive(Clone, Copy, Serialize, Deserialize, Debug, PartialEq)]
pub enum Kind {
    Audio,
    Main,
    Group,
    Return,
    Bus,
}
#[derive(Clone, Serialize, Deserialize, Debug, PartialEq)]
pub struct SendTo {
    pub to: usize,
    pub pre: bool,
    pub db: f32,
}
#[derive(Clone, Serialize, Deserialize, Debug, PartialEq)]
pub enum Effect {
    Vst(crate::vst::State),
    Core(u32, Vec<f32>),
    Gain(f32),
    Delay(usize),
    Duck(f32),
}
#[derive(Clone, Serialize, Deserialize, Debug, PartialEq)]
pub struct Insert {
    #[serde(skip)]
    pub editor_id: u64,
    pub bypass: bool,
    pub effect: Effect,
    #[serde(default)]
    pub automation: std::collections::BTreeMap<u32, Vec<(usize, f32)>>,
}
impl Insert {
    pub fn on(effect: Effect) -> Self {
        Self {
            effect,
            editor_id: 0,
            automation: Default::default(),
            bypass: false,
        }
    }
}
pub fn gain(db: f32) -> f32 {
    10f32.powf(db / 20.)
}
pub fn value(points: &[(usize, f32)], at: usize, default: f32) -> f32 {
    match points.partition_point(|&(t, _)| t <= at) {
        0 => default,
        n if n == points.len() => points[n - 1].1,
        n => {
            let (a, x) = points[n - 1];
            let (b, y) = points[n];
            x + (y - x) * (at - a) as f32 / (b - a) as f32
        }
    }
}
