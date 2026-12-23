# 需要 pip install fonttools brotli。改完文字或 styles.src.css 後執行：重建字型子集與 styles.css
import os,sys
from pathlib import Path
R=Path(__file__).resolve().parent.parent; N=R.parent
from fontTools.ttLib import TTFont
from fontTools import subset
from fontTools.varLib.instancer import instantiateVariableFont as inst
(R/'styles.css').write_text((R/'tools/styles.src.css').read_text('utf8').replace('/*TORN*/',(R/'tools/torn.css').read_text('utf8')),'utf8')
if '--css' in sys.argv: sys.exit()
text=set((R/'index.html').read_text('utf8')+(R/'app.js').read_text('utf8'))|{chr(i) for i in range(32,127)}|set('’“”…・｜／（）')
F=N/'NoiseDestroy/docs/美術總監/_src/fonts'
U=Path(os.environ['LOCALAPPDATA'])/'Microsoft/Windows/Fonts/ChenYuluoyan-2.0-Thin.ttf'
if not U.exists(): U=Path('C:/Windows/Fonts/ChenYuluoyan-2.0-Thin.ttf')
for src,out,axis,fam in ((F/'NotoSansTC[wght].ttf','sans',(400,900),None),(F/'NotoSerifTC[wght].ttf','serif',900,None),(F/'Anton.ttf','poster',None,None),(U,'hand',None,'SS Hand')):
    f=TTFont(src); miss=[c for c in text if ord(c)>126 and ord(c) not in f.getBestCmap()]
    o=subset.Options(); o.flavor='woff2'; o.layout_features=['*']; o.name_IDs=['*']; o.name_legacy=True; o.notdef_outline=True
    s=subset.Subsetter(o); s.populate(text=''.join(text)); s.subset(f)
    if axis: f=inst(f,{'wght':axis})
    if fam:
        lic=f['name'].getDebugName(13); (R/'assets/fonts/OFL-hand.txt').write_text((f['name'].getDebugName(0) or '')+'\n'+lic,'utf8')
        for r in f['name'].names:
            if r.nameID in (1,3,4,6,16): r.string=fam.replace(' ','') if r.nameID==6 else fam
    f.flavor='woff2'; p=R/f'assets/fonts/{out}.woff2'; f.save(p); print(out,p.stat().st_size,'缺字:',''.join(miss)[:60])
