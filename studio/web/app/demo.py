# SPDX-License-Identifier: AGPL-3.0-only
"""把 VocalSet 的 f9_row_straight.wav 故意弄成「錄得不太好」的示範歌聲。

用法：python web/app/demo.py f9_row_straight.wav out.wav，再用 ffmpeg 轉成 MP3。
來源：VocalSet 1.0，https://zenodo.org/records/1193957，CC BY 4.0。
"""
import sys
import numpy as np
from scipy import signal
from scipy.io import wavfile

rate, x = wavfile.read(sys.argv[1])
x = x[: int(rate * 12.2)].astype(float) / 32768
def shelf(x, f, db, high):  # RBJ 高低架
    a, w = 10 ** (db / 40), 2 * np.pi * f / rate
    c, s = (-np.cos(w) if high else np.cos(w)), np.sin(w) / np.sqrt(2) * np.sqrt(a) * 2
    b = [a * ((a + 1) - (a - 1) * c + s), 2 * a * ((a - 1) - (a + 1) * c), a * ((a + 1) - (a - 1) * c - s)]
    d = [(a + 1) + (a - 1) * c + s, -2 * ((a - 1) + (a + 1) * c), (a + 1) + (a - 1) * c - s]
    if high: b[1], d[1] = -b[1], -d[1]
    return signal.lfilter(b, d, x)
x = shelf(shelf(x, 3200, -7, True), 330, 5, False)      # 像隔著棉被
points = np.array([0, 2.2, 2.9, 5.2, 5.9, 8.4, 9.1, 10.4, 12.2])
levels = np.array([0, 0, -9, -9, 3, 3, -8, -3, -3.])     # 忽近忽遠
x *= 10 ** (np.interp(np.arange(len(x)) / rate, points, levels) / 20)
x += np.random.default_rng(20261224).normal(0, 10 ** (-72 / 20), len(x))
fade = np.linspace(0, 1, int(rate * .02))
x[: len(fade)] *= fade; x[-len(fade):] *= fade[::-1]
x *= .4 / np.abs(x).max()
wavfile.write(sys.argv[2], rate, np.round(x * 32767).astype(np.int16))
