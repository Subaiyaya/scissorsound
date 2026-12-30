# SPDX-License-Identifier: AGPL-3.0-only
"""只留頁面用到的字。改過文字或新增語言後重跑：python web/app/fonts.py 字型資料夾"""
import json, re, sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer
here, src = Path(__file__).parent, Path(sys.argv[1])
blocks = dict(re.findall(r"^  '?([\w-]+)'?: \{\n(.*?)^  \}", (here / 'lang.mjs').read_text(encoding='utf-8'), re.M | re.S))
assert set(blocks) == {'zh-TW', 'en', 'ja', 'ko', 'zh-CN'}, '新語言請在下面指定字型'  # ko、zh-CN 用系統字型
always = {chr(c) for c in range(32, 127)} | set('中文日本語…’，。、：（）')
west, tc, ja = always | set(blocks['en']), always | set(blocks['zh-TW']) | set(blocks['en']), always | set(blocks['ja'])
jobs = [
    ('sanstc.ttf', 'sans', 'SS Sans', (500, 900), tc), ('seriftc.ttf', 'serif', 'SS Serif', 900, tc),
    ('sansjp.ttf', 'sans-jp', 'SS Sans JP', (500, 900), ja), ('serifjp.ttf', 'serif-jp', 'SS Serif JP', 900, ja),
    ('anton.ttf', 'poster', 'SS Poster', None, west)]


def make(job):
    file, out, name, axis, text = job
    font = TTFont(src / file)
    text = {c for c in text if c.isprintable()}
    missing = sorted(c for c in text if ord(c) not in font.getBestCmap())
    options = subset.Options(layout_features=['kern', 'palt', 'liga', 'locl', 'ccmp'], notdef_outline=True, name_IDs=['*'])
    tool = subset.Subsetter(options)
    tool.populate(text=''.join(text))
    tool.subset(font)
    if axis: font = instancer.instantiateVariableFont(font, {'wght': axis})
    for n in font['name'].names:
        if n.nameID in (1, 3, 4, 6, 16): n.string = name.replace(' ', '') if n.nameID == 6 else name
    font.flavor = 'woff2'
    font.save(here / f'fonts/{out}.woff2')
    print(out, (here / f'fonts/{out}.woff2').stat().st_size, '缺字', ''.join(missing), flush=True)
    return out, ''.join(sorted(text - set(missing)))


if __name__ == '__main__':
    with ProcessPoolExecutor(3) as pool: cover = dict(pool.map(make, jobs))
    (here / 'fonts/coverage.json').write_text(json.dumps(cover, ensure_ascii=False, indent=1) + '\n', encoding='utf-8', newline='\n')
