# 靜音無頭 Edge 驗收：python tools/check.py <輸出資料夾>
# 只開一個 Edge，桌機、手機、離線三組在各自的隔離分頁同時跑。
import os,sys,threading,functools,subprocess,socket
from http.server import ThreadingHTTPServer,SimpleHTTPRequestHandler
from pathlib import Path
from playwright.sync_api import sync_playwright
R=Path(__file__).resolve().parent.parent; O=Path(sys.argv[1]); O.mkdir(parents=True,exist_ok=True)
PART=sys.argv[2] if len(sys.argv)>2 else ''
if not PART:
    k=socket.socket(); k.bind(('127.0.0.1',0)); port=k.getsockname()[1]; k.close()
    with sync_playwright() as p:
        b=p.chromium.launch(channel='msedge',headless=True,args=['--headless=new','--mute-audio',f'--remote-debugging-port={port}'])
        js=[subprocess.Popen([sys.executable,__file__,str(O),x,str(port)]) for x in ('desktop','mobile','file')]
        code=max([j.wait() for j in js]); b.close()
    sys.exit(code)
class H(SimpleHTTPRequestHandler):
    def log_message(self,*a): pass
ThreadingHTTPServer.request_queue_size=128
srv=ThreadingHTTPServer(('127.0.0.1',0),functools.partial(H,directory=str(R))); threading.Thread(target=srv.serve_forever,daemon=True).start()
base=os.environ.get('SITE_URL') or f'http://127.0.0.1:{srv.server_port}/'; bad=[]; n=0
OVER='''()=>{const w=document.documentElement.clientWidth;const r=[];if(document.documentElement.scrollWidth>w||document.body.scrollWidth>w)r.push('scrollWidth '+document.documentElement.scrollWidth+'/'+document.body.scrollWidth);
document.querySelectorAll('h1,h2,h3,p,li,button,a.btn,figure,label,.mark,.slab,.cut').forEach(e=>{if(e.closest('.sr,.skip')||e.matches('.sr,.skip'))return;const b=e.getBoundingClientRect();if(b.width&&(b.right>w+1||b.left<-1))r.push(e.tagName+'.'+e.className+' '+e.textContent.trim().slice(0,20)+' '+Math.round(b.left)+'~'+Math.round(b.right))
if(!e.matches('h1,.cut,.slab,.card .mark')&&e.scrollWidth>e.clientWidth+2&&e.clientWidth&&getComputedStyle(e).display!='inline')r.push('內溢 '+e.tagName+'.'+e.className+' '+e.textContent.trim().slice(0,20))});return r}'''
def ok(c,m):
    global n; n+=1
    if not c: bad.append(m)
with sync_playwright() as p:
    b=p.chromium.connect_over_cdp(f'http://127.0.0.1:{sys.argv[3]}')
    for dev,w,h in (('desktop',1280,800),('mobile',390,844)):
        if dev!=PART: continue
        c=b.new_context(viewport={'width':w,'height':h},device_scale_factor=1 if w>1000 else 2,is_mobile=w<1000,has_touch=w<1000,locale='zh-TW'); g=c.new_page()
        g.on('console',lambda m:m.type in('error','warning') and bad.append(f'{dev} console {m.text}')); g.on('pageerror',lambda e:bad.append(f'{dev} pageerror {e}'))
        g.on('response',lambda r:r.status>=400 and bad.append(f'{dev} {r.status} {r.url}')); g.on('requestfailed',lambda r:bad.append(f'{dev} failed {r.url}'))
        g.on('request',lambda r:r.url.startswith((base,'data:','blob:')) or bad.append('外部請求 '+r.url))
        g.goto(base,wait_until='networkidle'); g.evaluate('document.fonts.ready'); g.wait_for_timeout(1500)
        ok(g.locator('.cta a[href="./try/"]').count()==1 and g.request.get(base+'try/').status==200,f'{dev} 網頁試用入口')
        for l in ('zh','en'):
            if l=='en': g.evaluate('scrollTo(0,0)'); g.click('[data-set=en]')
            ok(g.evaluate('document.documentElement.dataset.lang')==l,f'{dev} 語言 {l}')
            left=g.evaluate("[...document.querySelectorAll('main *,footer *')].filter(e=>e.offsetParent&&!e.children.length&&/[\\u4e00-\\u9fff]/.test(e.textContent)).map(e=>e.textContent.trim())")
            if l=='en': print(dev,'英文版殘留中文:',left)
            g.evaluate("document.documentElement.style.scrollBehavior='auto';document.querySelectorAll('img').forEach(i=>i.loading='eager')"); g.wait_for_load_state('networkidle')
            g.wait_for_function("[...document.images].every(i=>i.complete&&i.naturalWidth)")
            for x in g.evaluate(OVER): ok(False,f'{dev} {l} 溢出 {x}')
            g.evaluate('scrollTo(0,0)'); g.wait_for_timeout(300); g.screenshot(path=O/f'{dev}-{l}-00-首屏.png')
            if l=='zh':
                g.click('[data-fix=click]'); g.click('[data-fix=ess]'); g.wait_for_timeout(900)
            for i,s in enumerate(('ideas','play','cooker','magnet','listen','wall','promise','get'),1):
                g.evaluate("s=>scrollTo(0,document.getElementById(s).getBoundingClientRect().top+scrollY-20)",s); g.wait_for_timeout(120); g.screenshot(path=O/f'{dev}-{l}-{i:02d}-{s}.png')
            g.evaluate("scrollTo(0,0);document.querySelector('.bar').style.position='relative'"); g.wait_for_timeout(150); H=g.evaluate('document.documentElement.scrollHeight'); [g.screenshot(path=O/f'{dev}-{l}-99-整頁{k+1}.png',full_page=True,clip={'x':0,'y':y,'width':w,'height':min(5000,H-y)}) for k,y in enumerate(range(0,H,5000))]; g.evaluate("document.querySelector('.bar').style.position=''")
            for x in g.evaluate("""()=>{const r=[];for(const [a,b] of [['.cooker .mark','.c-shot'],['.h-text h1:not([hidden])','.a-snake']]){const p=[...document.querySelectorAll(a)].find(e=>e.offsetParent),q=document.querySelector(b);if(!p||!q)continue;const m=p.getBoundingClientRect(),n=q.getBoundingClientRect();if(a[1]=='c'&&m.right>n.left&&m.left<n.right&&m.bottom>n.top&&m.top<n.bottom)r.push('重疊 '+a)}return r}"""): ok(False,f'{dev} {l} {x}')
            if l=='zh':
                g.click('#all'); ok(g.locator('#stuck img').count()==6,f'{dev} 全貼'); g.wait_for_timeout(700); g.evaluate("scrollTo(0,document.getElementById('play').offsetTop)"); g.screenshot(path=O/f'{dev}-zh-02-play-全貼.png'); g.click('#all'); ok(g.locator('#stuck img').count()==0,f'{dev} 全撕')
                want={'all':13,'repair':6,'dyn':4,'space':2,'pitch':2,'daw':1}
                want['repair']=g.evaluate("TOOLS.filter(x=>x.cat.includes('repair')).length")
                for k,v in want.items(): g.click(f'[data-cat={k}]'); ok(g.locator('.card:not(.yours)').count()==v,f'{dev} 篩選 {k}'); [ok(False,f'{dev} 篩選 {k} {x}') for x in g.evaluate(OVER)]
                g.click('[data-cat=all]')
                ok(g.evaluate('typeof window.AIR_CLIPS')=='undefined','音檔不應預載'); ok(not g.evaluate('playing'),'不應自動播放')
                g.click('#playBtn'); g.wait_for_function('playing',timeout=15000); g.click('#aBtn'); g.wait_for_timeout(500); ok(g.evaluate('nodes[1].g.gain.value>.9&&nodes[0].g.gain.value<.1'),f'{dev} 前後切換'); g.evaluate("scrollTo(0,document.getElementById('listen').offsetTop+60)"); g.screenshot(path=O/f'{dev}-zh-05-listen-處理後.png'); g.click('#playBtn'); ok(not g.evaluate('playing'),'停止'); g.click('#bBtn')
                for v in ('0','100'): g.locator('#force').fill(v)
                g.locator('.pull').screenshot(path=O/f'{dev}-zh-04-吸力100.png'); g.locator('#force').fill('55')
        g.reload(wait_until='networkidle'); ok(g.evaluate('lang')=='en',f'{dev} 重整後記住語言')
        c.close()
    if PART=='file':
        c=b.new_context(viewport={'width':1280,'height':800},locale='en-US'); g=c.new_page(); g.on('pageerror',lambda e:bad.append(f'file pageerror {e}')); g.on('requestfailed',lambda r:bad.append(f'file failed {r.url}'))
        g.goto((R/'index.html').as_uri(),wait_until='networkidle'); ok(g.evaluate('lang')=='en','英文瀏覽器預設英文'); ok(g.evaluate("[...document.fonts].filter(f=>f.status=='loaded').length>=3"),'離線字型'); g.click('#playBtn'); g.wait_for_function('playing',timeout=15000); ok(True,'')
        for w in (320,768,1000,1600):
            g.set_viewport_size({'width':w,'height':800}); g.wait_for_timeout(200)
            for l in('zh','en'): g.click(f'[data-set={l}]'); [ok(False,f'{w} {l} {x}') for x in g.evaluate(OVER)]
print(PART,'檢查',n,'問題',len(bad)); [print(' -',x) for x in dict.fromkeys(bad)]; sys.exit(bool(bad))
