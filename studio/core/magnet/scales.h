// SPDX-License-Identifier: AGPL-3.0-only
#pragma once
namespace magnet {
constexpr unsigned scaleMask(int root, int scale) {
    constexpr unsigned modes[] = {0, 0xab5, 0xfff, 0x5ad, 0x9ad, 0xaad, 0x295, 0x4a9, 0x6ad, 0x4e9};
    unsigned m = modes[scale];
    return ((m << root) | (m >> (12 - root))) & 4095;
}
} // namespace magnet
