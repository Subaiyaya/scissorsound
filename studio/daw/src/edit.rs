// SPDX-License-Identifier: AGPL-3.0-only
//! 片段以來源檔與幀位置參照素材。每個操作產生單次專案提交，預覽不寫入專案。
use super::*;
type Id = (usize, usize);

#[derive(Default, Clone)]
pub struct Editor {
    pub selected: Vec<Id>,
    // 可編輯音軌的相對順序，貼上時跨過主輸出與匯流排。
    clipboard: Vec<(usize, Clip)>,
}

fn audio(s: &Song) -> Vec<usize> {
    s.track_rows()
        .into_iter()
        .filter(|&i| s.tracks[i].kind == Kind::Audio && s.tracks[i].frozen.is_none())
        .collect()
}
fn rank(rows: &[usize], t: usize) -> Res<usize> {
    Ok(rows
        .iter()
        .position(|&id| id == t)
        .ok_or("請選擇未凍結的音軌")?)
}
fn remove(s: &mut Song, ids: &[Id]) {
    for &(t, k) in ids.iter().rev() {
        s.tracks[t].clips.remove(k);
    }
}
impl Editor {
    pub fn select(&mut self, t: usize, k: usize, toggle: bool) {
        if !toggle {
            self.selected.clear()
        }
        if let Some(i) = self.selected.iter().position(|&id| id == (t, k)) {
            self.selected.remove(i);
        } else {
            self.selected.push((t, k))
        }
    }
    pub fn marquee(&mut self, s: &Song, t1: usize, t2: usize, a: usize, b: usize, add: bool) {
        if !add {
            self.selected.clear()
        }
        let rows = s.track_rows();
        let row = |t| rows.iter().position(|&id| id == t).unwrap_or(rows.len());
        let (lo, hi) = (row(t1), row(t2));
        for t in audio(s) {
            if !(lo.min(hi)..=lo.max(hi)).contains(&row(t)) {
                continue;
            }
            for (k, c) in s.tracks[t].clips.iter().enumerate() {
                if c.at < a.max(b) && c.end() > a.min(b) && !self.selected.contains(&(t, k)) {
                    self.selected.push((t, k));
                }
            }
        }
    }
    fn ids(&self, s: &Song) -> Res<Vec<Id>> {
        let mut ids = self.selected.clone();
        ids.sort_unstable();
        ids.dedup();
        if ids.is_empty() {
            return Err("請先選取片段".into());
        }
        for &(t, k) in &ids {
            let tr = s.tracks.get(t).ok_or("請重新選取音軌")?;
            if tr.kind != Kind::Audio || tr.frozen.is_some() || k >= tr.clips.len() {
                return Err("請重新選取未凍結的片段".into());
            }
        }
        Ok(ids)
    }
    pub fn copy(&mut self, s: &Song) -> Res<()> {
        let ids = self.ids(s)?;
        let rows = audio(s);
        let first = ids
            .iter()
            .map(|id| rank(&rows, id.0))
            .collect::<Res<Vec<_>>>()?
            .into_iter()
            .min()
            .unwrap();
        let start = ids
            .iter()
            .map(|&(t, k)| s.tracks[t].clips[k].at)
            .min()
            .unwrap();
        self.clipboard = ids
            .into_iter()
            .map(|(t, k)| {
                let mut c = s.tracks[t].clips[k].clone();
                c.at -= start;
                (rank(&rows, t).unwrap() - first, c)
            })
            .collect();
        Ok(())
    }
    pub fn delete(&mut self, s: &mut Song) -> Res<()> {
        remove(s, &self.ids(s)?);
        self.selected.clear();
        Ok(())
    }
    pub fn cut(&mut self, s: &mut Song) -> Res<()> {
        self.copy(s)?;
        self.delete(s)
    }
    pub fn paste(&mut self, s: &mut Song, t: usize, at: usize) -> Res<()> {
        if self.clipboard.is_empty() {
            return Err("請先複製或剪下片段".into());
        }
        let rows = audio(s);
        let first = rank(&rows, t)?;
        let mut pending = vec![];
        for (i, c) in &self.clipboard {
            let dest = *rows.get(first + i).ok_or("下方可貼上的音軌不足")?;
            if c.end().saturating_add(at) > RATE * 86400 {
                return Err("超出專案長度".into());
            }
            let mut new = c.clone();
            new.at += at;
            pending.push((dest, new));
        }
        self.selected.clear();
        for (dest, new) in pending {
            let clips = &mut s.tracks[dest].clips;
            self.selected.push((dest, clips.len()));
            clips.push(new);
        }
        Ok(())
    }
    pub fn duplicate(&mut self, s: &mut Song) -> Res<()> {
        let ids = self.ids(s)?;
        let (mut start, mut end) = (usize::MAX, 0);
        for &(t, k) in &ids {
            let c = &s.tracks[t].clips[k];
            start = start.min(c.at);
            end = end.max(c.end());
        }
        let (new, sel) = self.preview(s, ids[0], ids[0].0, (end - start) as i64, true, 0)?;
        *s = new;
        self.selected = sel;
        Ok(())
    }
    pub fn preview(
        &self,
        s: &Song,
        anchor: Id,
        dest: usize,
        delta: i64,
        copy: bool,
        snap: usize,
    ) -> Res<(Song, Vec<Id>)> {
        let ids = self.ids(s)?;
        if !ids.contains(&anchor) {
            return Err("請先選取拖曳的片段".into());
        }
        let rows = audio(s);
        let shift = rank(&rows, dest)? as i64 - rank(&rows, anchor.0)? as i64;
        let mut pending = vec![];
        let mut min_at = usize::MAX;
        for &(t, k) in &ids {
            let target = rank(&rows, t)? as i64 + shift;
            let dst = *rows.get(target as usize).ok_or("移動範圍超出可用音軌")?;
            let c = s.tracks[t].clips[k].clone();
            min_at = min_at.min(c.at);
            pending.push((dst, c));
        }
        let mut by = delta.max(-(min_at as i64));
        if snap > 0 {
            let mut closest = None;
            for (dst, c) in &pending {
                for (k, d) in s.tracks[*dst].clips.iter().enumerate() {
                    if !copy && ids.binary_search(&(*dst, k)).is_ok() {
                        continue;
                    }
                    for x in [d.at, d.end()] {
                        for edge in [c.at, c.end()] {
                            let offset = x as i64 - edge as i64;
                            let gap = offset.abs_diff(by);
                            if offset >= -(min_at as i64)
                                && gap <= snap as u64
                                && closest.is_none_or(|(best, _)| gap < best)
                            {
                                closest = Some((gap, offset));
                            }
                        }
                    }
                }
            }
            if let Some((_, offset)) = closest {
                by = offset
            }
        }
        let mut song = s.clone();
        if !copy {
            remove(&mut song, &ids)
        }
        let mut sel = vec![];
        for (target, mut c) in pending {
            c.at = c.at.saturating_add_signed(by as isize);
            if c.at.saturating_add(c.len) > RATE * 86400 {
                return Err("超出專案長度".into());
            }
            let clips = &mut song.tracks[target].clips;
            sel.push((target, clips.len()));
            clips.push(c);
        }
        Ok((song, sel))
    }
    pub fn split(&mut self, s: &mut Song, at: usize) -> Res<()> {
        let ids = self.ids(s)?;
        let mut sel = vec![];
        for &(t, k) in ids.iter().rev() {
            let c = &s.tracks[t].clips[k];
            if c.at < at && at < c.end() {
                s.split(t, k, at);
                for (row, index) in &mut sel {
                    if *row == t {
                        *index += 1
                    }
                }
                sel.push((t, k + 1));
                sel.push((t, k));
            }
        }
        if sel.is_empty() {
            return Err("請將游標移到片段內".into());
        }
        sel.reverse();
        self.selected = sel;
        Ok(())
    }
    pub fn fade(&self, s: &mut Song, power: bool, len: usize) -> Res<()> {
        for (t, k) in self.ids(s)? {
            let src = &s.tracks[t].clips[k];
            let (a, b) = (src.at, src.end());
            for c in &mut s.tracks[t].clips {
                if c.at < b && c.end() > a {
                    c.equal_power = power;
                    c.crossfade = len;
                }
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn clipboard_rows_edges_and_fifty_steps() -> Res<()> {
        let dir = Path::new(".local").join("選取 つなぎ").join(media::id());
        let mut pr = project::Project::new(dir.clone())?;
        let data: Vec<_> = (0..4096)
            .map(|i| [(i as f32 * 0.05).sin() * 0.13; 2])
            .collect();
        for (at, voice) in [(200, false), (511, true), (1317, true)] {
            let (key, a) = codec::store(&dir, &data)?;
            pr.insert(key, a, voice, at)?;
        }
        let original = pr.song.clone();
        let rendered = codec::mix(&original, &pr.pool, MAIN)?;
        let mut e = Editor::default();
        e.marquee(&original, 4, 3, 3000, 1400, false);
        assert_eq!(e.selected, [(3, 0), (4, 0)]);
        e.select(4, 0, true);
        assert_eq!(e.selected, [(3, 0)]);
        e.select(4, 0, true);
        let (mut s, sel) = e.preview(&original, (3, 0), 1, -1024, false, 0)?;
        assert_eq!(sel, [(1, 0), (3, 0)]);
        assert_eq!((s.tracks[1].clips[0].at, s.tracks[3].clips[0].at), (0, 806));
        assert!(e.preview(&original, (3, 0), 4, 0, false, 0).is_err());
        e.selected = sel;
        e.cut(&mut s)?;
        let empty = s.clone();
        assert!(e.paste(&mut s, 4, 0).is_err());
        assert_eq!(s, empty);
        e.paste(&mut s, 3, 511)?;
        assert_eq!(s, original);
        e.duplicate(&mut s)?;
        assert_eq!(s.tracks[3].clips[1].at, 5413);
        e.delete(&mut s)?;
        assert_eq!(s, original);
        e.select(3, 0, false);
        let (copy, sel) = e.preview(&s, (3, 0), 3, 4091, true, 6)?;
        assert_eq!(sel, [(3, 1)]);
        assert_eq!(copy.tracks[3].clips[1].at, 4607);
        let (free, _) = e.preview(&s, (3, 0), 3, 4091, true, 0)?;
        assert_eq!(free.tracks[3].clips[1].at, 4602);
        let mut states = vec![original.clone()];
        for i in 0..50 {
            let mut next = pr.song.clone();
            match i % 5 {
                0 => {
                    e.select(3, 0, false);
                    e.duplicate(&mut next)?;
                }
                1 => {
                    let (moved, ids) = e.preview(&next, (3, 1), 4, -387, false, 0)?;
                    next = moved;
                    e.selected = ids;
                }
                2 => e.fade(&mut next, true, 127)?,
                3 => {
                    let at = next.tracks[4].clips[1].at + 1217;
                    e.split(&mut next, at)?;
                }
                _ => {
                    e.delete(&mut next)?;
                    next.tracks[3].clips[0].at += 17;
                }
            }
            assert_ne!(next, pr.song);
            pr.commit(next)?;
            states.push(pr.song.clone());
        }
        let reopened = project::Project::open(dir.clone())?;
        assert_eq!(reopened.song, pr.song);
        assert_eq!(
            codec::mix(&pr.song, &pr.pool, MAIN)?,
            codec::mix(&reopened.song, &reopened.pool, MAIN)?
        );
        drop(reopened);
        for state in states[..50].iter().rev() {
            pr.undo(false)?;
            assert_eq!(&pr.song, state);
        }
        assert_eq!(codec::mix(&pr.song, &pr.pool, MAIN)?, rendered);
        for state in &states[1..] {
            pr.undo(true)?;
            assert_eq!(&pr.song, state);
        }
        drop(pr);
        fs::remove_dir_all(dir)?;
        Ok(())
    }
}
