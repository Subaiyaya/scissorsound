// SPDX-License-Identifier: AGPL-3.0-only
// 把壞掉的樣本換成靜音，過大的值收回合理範圍，再乘上增益。
export function tidy(x, gain = 1) {
  for (let i = 0; i < x.length; ++i) {
    const v = x[i];
    x[i] = v === v && v !== Infinity && v !== -Infinity ? Math.max(-8, Math.min(8, v)) * gain : 0;
  }
}
