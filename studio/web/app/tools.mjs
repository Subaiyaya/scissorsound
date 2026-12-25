// SPDX-License-Identifier: AGPL-3.0-only
// 九款工具在網頁上露出的參數。範圍和預設值抄自 studio/core，雲端測試會逐項和 WASM 內建的表核對，不一致就不過。
// show：main 一打開就看得到，more 收在「更多」裡；沒列出的參數（只聽、獨聽、旁通等）維持核心預設值。
const P = (id, min, max, def, step, unit, show = 'main', type = 'range') => ({id, min, max, def, step, unit, show, type});
const band = i => {
  const f = [80, 150, 300, 600, 1200, 2500, 5000, 10000][i - 1];
  return [P('on' + i, 0, 1, 0, 1, '', 'main', 'toggle'), P('freq' + i, 20, 20000, f, .1, 'Hz', 'main', 'log'), P('gain' + i, -18, 18, 0, .1, 'dB'),
    P('q' + i, .25, 12, 1, .01, ''), P('type' + i, 0, 4, 0, 1, '', 'more', 'select'), P('range' + i, -18, 18, 0, .1, 'dB', 'more'), P('threshold' + i, -72, 0, -24, .1, 'dB', 'more')];
};
export const TOOLS = {
  click: {name: 'Click Zapper', params: [P('repair', 0, 100, 100, .1, '%'), P('plosive', 0, 100, 70, .1, '%'), P('sensitivity', 0, 100, 55, .1, '%', 'more')]},
  room: {name: 'Room Shaver', params: [P('amount', 0, 100, 70, .1, '%'), P('protect', 0, 100, 80, .1, '%', 'more')]},
  magnet: {name: 'Pitch Magnet', params: [P('root', 0, 11, 0, 1, '', 'main', 'select'), P('scale', 0, 9, 2, 1, '', 'main', 'select'), P('speed', 0, 200, 20, 1, 'ms'), P('elastic', 0, 100, 30, 1, '%'),
    P('sustain', 0, 100, 50, 1, '%', 'more'), P('shift', 0, 1, 0, 1, '', 'more', 'toggle'), P('pitch', -12, 12, 0, 1, 'st', 'more'), P('formant', -6, 6, 0, .1, 'st', 'more'), P('shiftmix', 0, 100, 100, 1, '%', 'more')]},
  ride: {name: 'Volume Babysitter', params: [P('target', -36, -10, -20, .1, 'dB'), P('range', 0, 15, 6, .1, 'dB'), P('speed', 50, 900, 240, 1, 'ms', 'more'), P('floor', -70, -30, -48, 1, 'dB', 'more'), P('voice', 45, 95, 70, 1, '%', 'more')]},
  eq: {name: 'Tone Barber', params: [1, 2, 3, 4, 5, 6, 7, 8].flatMap(band)},
  ess: {name: 'Snake Silencer', params: [P('amount', 0, 18, 8, .1, 'dB'), P('sense', 0, 100, 50, 1, '%'), P('release', 8, 160, 32, 1, 'ms', 'more'), P('bias', -100, 100, 0, 1, '%', 'more')]},
  glue: {name: 'Vocal Squeezer', params: [P('amount', 0, 100, 45, .1, '%'), P('mix', 0, 100, 100, .1, '%', 'more'), P('threshold', -48, 0, -22, .1, 'dB', 'more'), P('ratio', 1, 10, 3, .1, ':1', 'more'),
    P('attack', .5, 80, 12, .1, 'ms', 'more'), P('release', 25, 600, 120, 1, 'ms', 'more'), P('makeup', 0, 100, 65, 1, '%', 'more')]},
  space: {name: 'Space Inflater', params: [P('size', 0, 100, 42, .1, '%'), P('decay', .25, 6, 1.65, .01, 's'), P('distance', 0, 100, 18, .1, '%'), P('brightness', 0, 100, 58, .1, '%', 'more'),
    P('lowcut', 20, 650, 145, 1, 'Hz', 'more'), P('predelay', 0, 180, 32, .1, 'ms', 'more')]},
  push: {name: 'Loudness Bouncer', params: [P('drive', 0, 24, 3, .1, 'dB'), P('ceiling', -12, 0, -1, .1, 'dBTP'), P('release', 30, 600, 120, 1, 'ms', 'more'), P('key', 0, 100, 100, 1, '%', 'more')]}
};
// 預設排法：先清雜音、回音，再修音準、扶音量、修音色、夾齒音、壓縮，殘響之後才是最後一道音量保全。
export const ORDER = ['click', 'room', 'magnet', 'ride', 'eq', 'ess', 'glue', 'space', 'push'];
export const defaults = id => Object.fromEntries(TOOLS[id].params.map(p => [p.id, p.def]));

const clean = {on1: 1, type1: 3, freq1: 80, q1: .7};
// 一鍵情境：on 是要開的工具，set 只寫跟預設不同的地方。數字是對 -20 LUFS 的人聲調的。
export const PRESETS = {
  auto: {on: ['click', 'ride', 'eq', 'ess', 'glue', 'push'], set: {
    click: {repair: 80, plosive: 60},
    ride: {target: -20, range: 7, speed: 220},
    eq: {...clean, on3: 1, freq3: 300, gain3: -3, q3: .9, on6: 1, freq6: 3600, gain6: 3.5, q6: .8, range6: -3, threshold6: -24, on8: 1, type8: 2, freq8: 9000, gain8: 3, q8: .7},
    ess: {amount: 7, sense: 50},
    glue: {amount: 45, ratio: 3, attack: 12, release: 120},
    push: {drive: 1, ceiling: -1, release: 120}
  }},
  muffled: {on: ['ride', 'eq', 'ess', 'glue', 'push'], set: {
    ride: {target: -20, range: 4, speed: 300},
    eq: {...clean, freq1: 100, on3: 1, freq3: 280, gain3: -5, q3: .8, on5: 1, freq5: 2200, gain5: 2, q5: .7, on6: 1, freq6: 4500, gain6: 4, q6: .7, on8: 1, type8: 2, freq8: 8000, gain8: 6, q8: .7},
    ess: {amount: 10, sense: 60},
    glue: {amount: 35, ratio: 2.5, attack: 15, release: 120},
    push: {drive: 1, ceiling: -1, release: 120}
  }},
  uneven: {on: ['ride', 'eq', 'ess', 'glue', 'push'], set: {
    ride: {target: -19, range: 11, speed: 150, floor: -50},
    eq: {...clean, on3: 1, freq3: 300, gain3: -1.5, q3: .9},
    ess: {amount: 6, sense: 45},
    glue: {amount: 65, ratio: 4, attack: 8, release: 110},
    push: {drive: 1, ceiling: -1, release: 100}
  }},
  hissy: {on: ['ride', 'eq', 'ess', 'glue', 'push'], set: {
    ride: {target: -20, range: 4, speed: 300},
    eq: {...clean, on7: 1, freq7: 7000, gain7: -1.5, q7: 1.2, range7: -5, threshold7: -42},
    ess: {amount: 15, sense: 80, release: 40},
    glue: {amount: 30, ratio: 2.5, attack: 15, release: 130},
    push: {drive: 0, ceiling: -1, release: 120}
  }},
  thin: {on: ['ride', 'eq', 'ess', 'glue', 'space', 'push'], set: {
    ride: {target: -20, range: 5, speed: 260},
    eq: {...clean, freq1: 70, on2: 1, type2: 1, freq2: 220, gain2: 4, q2: .7, on5: 1, freq5: 900, gain5: 1.5, q5: .7, on6: 1, freq6: 3500, gain6: -1.5, q6: .9},
    ess: {amount: 6, sense: 50},
    glue: {amount: 75, ratio: 3.5, attack: 20, release: 160},
    space: {size: 30, decay: 1.1, distance: 10, predelay: 20},
    push: {drive: 2, ceiling: -1, release: 140}
  }},
  roomy: {on: ['click', 'room', 'ride', 'eq', 'ess', 'glue', 'push'], set: {
    click: {repair: 90, plosive: 70},
    room: {amount: 75, protect: 80},
    ride: {target: -20, range: 6, speed: 240},
    eq: {...clean, freq1: 100, on3: 1, freq3: 350, gain3: -2.5, q3: .9},
    ess: {amount: 7, sense: 50},
    glue: {amount: 40, ratio: 3, attack: 12, release: 120},
    push: {drive: 1, ceiling: -1, release: 120}
  }},
  dry: {on: ['ride', 'eq', 'ess', 'glue', 'space', 'push'], set: {
    ride: {target: -20, range: 6, speed: 240},
    eq: {...clean, on6: 1, freq6: 3200, gain6: 2, q6: .8, on8: 1, type8: 2, freq8: 10000, gain8: 2.5, q8: .7},
    ess: {amount: 8, sense: 55},
    glue: {amount: 45, ratio: 3, attack: 12, release: 120},
    space: {size: 55, decay: 2.2, distance: 28, brightness: 55, lowcut: 180, predelay: 40},
    push: {drive: 1, ceiling: -1, release: 120}
  }},
  pitchy: {on: ['magnet', 'ride', 'eq', 'ess', 'glue', 'push'], set: {
    magnet: {root: 0, scale: 2, speed: 30, elastic: 40, sustain: 50},
    ride: {target: -20, range: 6, speed: 240},
    eq: {...clean, on3: 1, freq3: 300, gain3: -2, q3: .9, on6: 1, freq6: 3500, gain6: 2, q6: .8},
    ess: {amount: 7, sense: 50},
    glue: {amount: 45, ratio: 3, attack: 12, release: 120},
    push: {drive: 1, ceiling: -1, release: 120}
  }}
};
// 情境換成整條鏈的樣子：順序回到預設，沒列到的工具關掉、參數回預設。
export function preset(name) {
  const p = PRESETS[name];
  return ORDER.map(id => ({id, on: p.on.includes(id), values: {...defaults(id), ...p.set[id]}}));
}
// 送進背景執行緒的只有開著的工具，參數全部帶上，原生對照組照同一份設定跑。
export const slots = chain => chain.filter(s => s.on).map(({id, values}) => ({id, set: {...values}}));
