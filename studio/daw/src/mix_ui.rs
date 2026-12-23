use super::*;
use std::time::Instant;
#[derive(Default, Clone)]
pub(super) struct Ballistic {
    pub db: f32,
    pub hold: f32,
    pub clip: bool,
    ttl: f32,
}
impl Ballistic {
    pub fn update(&mut self, v: f32, dt: f32) {
        self.db = v.max(self.db * 10f32.powf(-24. * dt / 20.));
        if self.db < 0.0001 {
            self.db = 0.
        }
        self.ttl -= dt;
        if v >= self.hold || self.ttl <= 0. {
            self.hold = self.db;
            self.ttl = 1.5
        }
        self.clip |= v > 1.;
    }
}
#[derive(Default)]
pub(super) struct MixUi {
    pub meters: Vec<Ballistic>,
    pub main: [Ballistic; 2],
    last: Option<Instant>,
    pub action: Option<Act>,
    pub point: (i32, i32),
    pub value: f32,
    wheel: Option<(Act, Instant, usize)>,
}
impl App {
    pub(super) fn read_peaks(&mut self) {
        let now = Instant::now();
        let dt = self
            .mix_ui
            .last
            .replace(now)
            .map_or(0., |t| now.duration_since(t).as_secs_f32());
        self.mix_ui
            .meters
            .resize(self.pr.song.tracks.len(), Ballistic::default());
        for (i, m) in self.mix_ui.meters.iter_mut().enumerate() {
            let v = self
                .active
                .as_ref()
                .and_then(|a| a.meters.get(i))
                .map_or(0., |p| f32::from_bits(p.swap(0, Ordering::Relaxed) as u32));
            m.update(v, dt);
        }
        for (i, m) in self.mix_ui.main.iter_mut().enumerate() {
            let v = self.active.as_ref().map_or(0., |a| {
                f32::from_bits(a.main_peaks[i].swap(0, Ordering::Relaxed) as u32)
            });
            m.update(v, dt);
        }
    }
    pub fn clear_peak(&mut self, x: i32, y: i32) -> bool {
        if y >= self.height - 34 && x >= 190 && x < self.width - 175 {
            for m in &mut self.mix_ui.main {
                m.clip = false
            }
            return true;
        }
        if (11..196).contains(&x) && y >= TOP {
            if let Some(i) = self.track_at(y) {
                if let Some((b, _)) = self.hits.iter().find(|(_, a)| *a == Fader(i)) {
                    if (b.1 + 12..b.1 + 17).contains(&y) {
                        if let Some(m) = self.mix_ui.meters.get_mut(i) {
                            m.clip = false;
                        }
                        return true;
                    }
                }
            }
        }
        false
    }
    pub(super) fn mix_start(&mut self, action: Act, i: usize, x: i32, y: i32, shift: bool) {
        if self.t != i {
            self.focus(i)
        }
        self.drag = Some(Drag::Fader(i));
        self.fine = shift;
        let t = &self.pr.song.tracks[i];
        let db = value(&t.curve, self.at, t.db);
        let mut v = if matches!(action, Pan(_)) { t.pan } else { db };
        if matches!(action, Fader(_)) && (x - 12 - fader_pos(db)).abs() > 4 {
            self.fader(i, x);
            let t = &self.preview.as_ref().unwrap().tracks[i];
            v = value(&t.curve, self.mix_position(), t.db)
        }
        self.mix_ui.action = Some(action);
        self.mix_ui.point = (x, y);
        self.mix_ui.value = v;
    }
    pub(super) fn mix_drag(&mut self, i: usize, x: i32, y: i32) {
        let m = &mut self.mix_ui;
        let scale = if self.fine { 0.1 } else { 1. };
        let dx = (x - m.point.0) as f32 * scale;
        let dy = (m.point.1 - y) as f32 * scale;
        m.point = (x, y);
        let mut song = self.pr.song.clone();
        let tr = &mut song.tracks[i];
        if matches!(m.action, Some(Pan(_))) {
            m.value = (m.value + dx / 70.).clamp(-1., 1.);
            tr.pan = if m.value.abs() <= 0.030001 {
                0.
            } else {
                m.value
            };
        } else {
            let db = if matches!(m.action, Some(Vol(_))) {
                m.value + dy * 0.1
            } else {
                let u = if m.value < -12. {
                    (m.value + 90.) * 90. / 78.
                } else {
                    90. + (m.value + 12.) * 90. / 24.
                };
                let u = (u + dx).clamp(0., 180.);
                if u < 90. {
                    u * 78. / 90. - 90.
                } else {
                    (u - 90.) * 24. / 90. - 12.
                }
            }
            .clamp(-90., 12.);
            m.value = db;
            self.change_volume(tr, db);
        }
        self.preview = Some(song);
        self.preview_mix()
    }
    pub fn mix_wheel(&mut self, action: Act, n: i32, fine: bool) -> Res<()> {
        if self.busy.is_some() || self.drag.is_some() || self.panel.is_some() {
            return Ok(());
        }
        let mut song = self.pr.song.clone();
        match action {
            Pan(i) => {
                let p = &mut song.tracks[i].pan;
                *p = (*p + n as f32 * if fine { 0.01 } else { 0.05 }).clamp(-1., 1.)
            }
            Vol(i) | Fader(i) => {
                let t = &mut song.tracks[i];
                let db = value(&t.curve, self.mix_position(), t.db);
                self.change_volume(
                    t,
                    (db + n as f32 * if fine { 0.1 } else { 0.5 }).clamp(-90., 12.),
                )
            }
            _ => return Ok(()),
        }
        if song == self.pr.song {
            return Ok(());
        }
        if self.mix_ui.wheel.is_some_and(|(a, when, id)| {
            a == action && when.elapsed().as_millis() < 450 && self.pr.can_merge(id)
        }) {
            self.pr.merge_latest(song)?;
            self.update_mix();
        } else {
            self.commit_mix(song)?
        }
        self.mix_ui.wheel = Some((action, Instant::now(), self.pr.revision()));
        Ok(())
    }
}
