// Adapted from Xirius a28191d, Copyright (c) 2026 The Xirius Authors. MIT, licenses/Xirius-MIT.txt
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Output {
    Master,
    Bus(usize),
    /// Nowhere: the channel is heard only through the sidechain keys it feeds (MIX-049), so
    /// nothing of it reaches the master or a bus.
    Keys,
}
/// The bus input delays used both by PDC and automation; buses feed later buses.
pub fn arrivals(tracks: &[Route], buses: &[Route]) -> (Vec<u32>, u32) {
    let mut arrive = vec![0u32; buses.len()];
    let mut master = 0;
    let reach = |to: Output, late: u32, arrive: &mut [u32], master: &mut u32| match to {
        Output::Master => *master = (*master).max(late),
        Output::Bus(b) => arrive[b] = arrive[b].max(late),
        Output::Keys => {}
    };
    for t in tracks {
        reach(t.output, t.latency, &mut arrive, &mut master);
        for &b in &t.sends {
            reach(Output::Bus(b), t.latency, &mut arrive, &mut master);
        }
        for &(b, source) in &t.pad_outputs {
            reach(Output::Bus(b), source, &mut arrive, &mut master);
        }
    }
    for (i, b) in buses.iter().enumerate() {
        let late = arrive[i] + b.latency;
        reach(b.output, late, &mut arrive, &mut master);
        for &to in &b.sends {
            reach(Output::Bus(to), late, &mut arrive, &mut master);
        }
    }
    (arrive, master)
}
/// A node's own latency (source and inserts) and where its signal goes.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Route {
    pub latency: u32,
    pub output: Output,
    /// The bus of each send, in order.
    pub sends: Vec<usize>,
    /// Direct pad outputs: destination and source latency.
    pub pad_outputs: Vec<(usize, u32)>,
}

/// The compensation delays of one node's connections.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Compensation {
    pub output: u32,
    pub sends: Vec<u32>,
    pub pad_outputs: Vec<u32>,
}

/// Delays for every connection so that all the paths meeting at a bus or the master arrive
/// equally late (ENG-010). Buses only feed buses after them. Returns the delays of the tracks and
/// buses and the latency of the whole mix, master inserts included.
pub fn compensate(
    tracks: &[Route],
    buses: &[Route],
    master_latency: u32,
) -> (Vec<Compensation>, Vec<Compensation>, u32) {
    let (arrive, master) = arrivals(tracks, buses);
    let at = |to: Output, late: u32| match to {
        Output::Master => master - late,
        Output::Bus(b) => arrive[b] - late,
        Output::Keys => 0,
    };
    let delays = |r: &Route, late: u32| Compensation {
        output: at(r.output, late),
        sends: r.sends.iter().map(|&b| arrive[b] - late).collect(),
        pad_outputs: r
            .pad_outputs
            .iter()
            .map(|&(b, source)| arrive[b] - source)
            .collect(),
    };
    let track_delays = tracks.iter().map(|t| delays(t, t.latency)).collect();
    let bus_delays = buses
        .iter()
        .enumerate()
        .map(|(i, b)| delays(b, arrive[i] + b.latency))
        .collect();
    (track_delays, bus_delays, master + master_latency)
}
