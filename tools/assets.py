# 一次性素材轉檔：截圖、紙雲、網點頻譜、試聽音檔。來源路徑為本機專案。
import base64,subprocess,random
from pathlib import Path
import numpy as np
from PIL import Image,ImageDraw
from scipy.io import wavfile
from scipy import signal
R=Path(__file__).resolve().parent.parent; N=R.parent; A=R/'assets'
def web(src,dst,w,q=84):
    i=Image.open(src); i=i.convert('RGBA' if 'A' in i.mode else 'RGB')
    if i.width>w: i=i.resize((w,round(i.height*w/i.width)),Image.LANCZOS)
    i.save(A/dst,quality=q,method=6)
W=N/'CoverTools/daw/.local/wave1/after-screens'
web(W/'zh-TW-150-0.png','shots/cook-zh.webp',1600); web(W/'en-150-0.png','shots/cook-en.webp',1600)
web(N/'Cooker-magnet/.local/shots/magnet-signal-150.png','shots/magnet.webp',1140,88)
web(N/'PitchTool/.local/wave/review/cut-1280-100.png','shots/pitch.webp',1280)
for a,b in (('cloud_cobalt_0','cloud-a'),('cloud_dots_0','cloud-b'),('cloud_sky_0','cloud-c'),('kraft_star','star')):
    web(N/f'AirRestore/airrestore/web/art/{a}.png',f'art/{b}.webp',420)
# 網點頻譜
D=N/'AirRestore/docs/assets/demo_audio'; P=10; C,Rw=96,44
def spec(n):
    sr,x=wavfile.read(D/f'{n}.wav'); x=x.astype(float); x/=2**31 if np.abs(x).max()>2**24 else 2**23
    f,t,z=signal.stft(x.mean(1),sr,nperseg=2048,noverlap=1024); db=20*np.log10(np.abs(z)+1e-9)
    out=np.zeros((Rw,C))
    for r in range(Rw):
        m=(f>=r*20000/Rw)&(f<(r+1)*20000/Rw)
        for c in range(C): out[r,c]=db[m][:,int(c*db.shape[1]/C):int((c+1)*db.shape[1]/C)+1].mean()
    return out
a,b=spec('before'),spec('after'); lo,hi=np.percentile(b,3),b.max()
for n,v in (('before',a),('after',b)):
    s=2; im=Image.new('RGBA',(C*P*s,Rw*P*s)); d=ImageDraw.Draw(im)
    for r in range(Rw):
        for c in range(C):
            k=np.clip((v[r,c]-lo)/(hi-lo),0,1)**.7*P*.62*s
            if k<1.2: continue
            x=(c+.5+(r%2)*.5)*P*s; y=(Rw-r-.5)*P*s
            d.ellipse((x-k,y-k,x+k,y+k),fill='#C32B20' if r*20000/Rw>=15000 else '#17365F')
    im.resize((C*P,Rw*P),Image.LANCZOS).save(A/f'art/spec-{n}.webp',quality=80,method=6)
js=[]
for n in ('before','after'):
    o=A/f'audio/air-{n}.mp3'
    subprocess.run(['ffmpeg','-v','error','-y','-i',D/f'{n}.wav','-map_metadata','-1','-c:a','libmp3lame','-b:a','320k','-cutoff','20000',o],check=True)
    js.append(f'"{n}":"{base64.b64encode(o.read_bytes()).decode()}"')
(A/'audio/air.js').write_text('window.AIR_CLIPS={'+','.join(js)+'}\n')
# 撕紙邊
random.seed(113)
def walk(n,amp):
    y=random.random()*amp; o=[]
    for _ in range(n): y=min(amp,max(0,y+random.uniform(-.55,.55)*amp)); o.append(round(y,1))
    return o
def card(n=26,m=16,amp=6):
    t,r,b,l=walk(n,amp),walk(m,amp),walk(n,amp),walk(m,amp)
    p=[f'{100*i/n:.1f}% {t[i]}px' for i in range(1,n)]
    p+=[f'calc(100% - {r[i]}px) {100*i/m:.1f}%' for i in range(m)]
    p+=[f'{100-100*i/n:.1f}% calc(100% - {b[i]}px)' for i in range(n)]
    p+=[f'{l[i]}px {100-100*i/m:.1f}%' for i in range(m)]
    return 'polygon('+','.join(p)+')'
def edge(n=70,amp=20):
    y=walk(n+1,amp); return 'polygon('+','.join(f'{100*i/n:.2f}% {y[i]}px' for i in range(n+1))+',100% 100%,0 100%)'
v=[f'--torn-{i}:{card()};' for i in 'abc']+[f'--strip-{i}:{card(16,4,4)};' for i in 'ab']+[f'--edge-{i}:{edge()};' for i in 'ab']
(R/'tools/torn.css').write_text(':root{\n'+'\n'.join(v)+'\n}\n')
