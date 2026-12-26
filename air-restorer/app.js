// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
const $ = id => document.getElementById(id);
const api = (window.HF_SPACE_API_URL || "").replace(/\/+$/, "");
const local = /^http:\/\/127\.0\.0\.1(:\d+)?$/.test(api);
const copy = {
 studio:["翻唱錄音室","Cover Studio"], headline:["把被切掉的高頻，貼回去。","Tape the missing highs back on."],
 lead:["找出壓縮切在哪裡，再由 Overtone 模型推估缺少的高頻。","Find where compression made the cut. The Overtone model estimates what went missing."],
 pick:["挑一首伴奏","Pick a track"], busy:["修復中","Restoring"], result:["修好了","All done"], checked:["檢查好了","Checked"],
 drop:["把音檔拖到這裡","Drop your track here"], choose:["選擇音檔","Choose a file"], changeFile:["重新選檔","Change file"],
 limits:["WAV · FLAC · MP3　5 分鐘、25 MiB 以內","WAV · FLAC · MP3, up to 5 min / 25 MiB"],
 privacy:["按下修復才會上傳到 Hugging Face，約 10 分鐘後清除。請只上傳可分享的內容。","Audio goes to Hugging Face only when you press Restore, and is cleared after about 10 minutes. Only upload audio you can share."],
 local:["本機預覽，音檔只傳到這台電腦的伺服器。","Local preview. Audio stays on this computer."],
 offline:["線上版尚未啟用，可先下載 Windows 版。","Online processing is not configured. Try the Windows version."],
 send:["上傳並修復","Upload & restore"],
 s0:["上傳","Upload"], s1:["排隊","Queue"], s2:["補回高頻","Restore"], s3:["輸出","Export"],
 free:["免費 ZeroGPU","Free ZeroGPU"], onlocal:["本機","Local"],
 change:["截頻以上能量","High-band energy"], gputime:["模型運算","Model time"], seconds:[" 秒"," s"],
 dry:["修復前","Original"], wet:["修復後","Restored"], live:["播放中","Live"],
 fixed:["以上被切掉，已補回","and up was cut. Restored."], bypass:["沒有被切掉，不用修","No cut found. Nothing to fix."],
 download:["下載 24 位元 WAV","Download 24-bit WAV"], again:["換一首","New track"],
 win:["下載 Windows 版","Get the Windows app"], space:["開啟 Hugging Face","Open on Hugging Face"], credits:["素材與授權","Credits"],
 demo:["示範","Demo"], demoname:["合成伴奏","Synthetic track"], mine:["你的音檔","Your track"],
 startitle:["覺得高頻回來了嗎？幫我們點顆 ⭐ Star 吧","Hear the air come back? Leave a ⭐ Star"],
 starbody:["Air Restorer 是完全免費、開源的小工具。如果它幫你救回了這首歌，花 2 秒到 GitHub 按個 Star，就能讓更多音樂人和創作者找到它！","Air Restorer is 100% free and open-source. If it rescued your track, a 2-second Star on GitHub helps more creators discover it!"],
 stargo:["⭐ 前往 GitHub 按 Star","⭐ Star on GitHub"], starlater:["下次再說","Maybe later"],
 play:["播放","Play"], pause:["暫停","Pause"], seek:["播放位置","Playback position"], match:["等響度","Loudness matched"], unity:["原始音量","Unity gain"],
 wake:["正在喚醒免費 Space，第一次可能要等幾分鐘。","Waking up the Space. The first run can take a few minutes."], connect:["正在連接本機服務…","Connecting to the local server…"],
 upload:["上傳中…","Uploading…"], queued:["排隊等免費 GPU，請保持分頁開啟。","Waiting for a free GPU. Keep this tab open."], analyzing:["正在找被切掉的地方…","Looking for the cut…"],
 restoring:["正在補回高頻…","Restoring the highs…"], mixing:["正在混合高頻…","Blending the highs…"], encoding:["配平試聽音量，輸出 WAV…","Matching loudness, writing WAV…"], fetching:["準備試聽…","Preparing the preview…"],
 size:["檔案太大，請選 25 MiB 以內的檔案。","Please choose a file up to 25 MiB."],
 duration:["請選擇 0.5 秒至 5 分鐘的音檔。","Choose a track between 0.5 seconds and 5 minutes."],
 format:["請選可讀取的單聲道或立體聲 WAV、FLAC 或 MP3，取樣率為 44.1 或 48 kHz。","Choose a readable mono or stereo WAV, FLAC or MP3 at 44.1 or 48 kHz."],
 full:["現在排隊的人比較多，晚點再試，或改用下面的方式。","The queue is full right now. Try again later, or use one of these."],
 failed:["連線中斷了。再試一次，或改用下面的方式。","The connection dropped. Try again, or use one of these."],
 localhost:["請先啟動本機後端，再按修復重試。","Start the local server and try again."],
 expired:["檔案已過期，請重新上傳。","The files expired. Please upload again."], processing:["這首沒有修成功。再試一次，或改用 Windows 版。","That one didn't work. Try again, or use the Windows app."],
 quota:["今天的免費 GPU 額度用完了。登入 Hugging Face 用自己的額度，或下載 Windows 版，不限次數。","Today's free GPU quota is used up. Sign in on Hugging Face to use your own, or get the Windows app with no limits."],
 nogpu:["目前分不到免費 GPU，可能是今天的額度用完了。可以登入 Hugging Face 再試，或下載 Windows 版。","No free GPU available, possibly because today's quota ran out. Sign in on Hugging Face, or get the Windows app."],
 rate:["請求太頻繁，請稍後再試，或改用下面的方式。","Too many requests. Try later, or use one of these."],
 signin:["請直接到 Hugging Face 確認存取權限。","Open it on Hugging Face to check access."],
 timeout:["處理逾時，請改用短一點的片段，或下載 Windows 版。","Time limit reached. Try a shorter clip, or get the Windows app."],
 preview:["此裝置無法試聽，仍可下載修復檔。","Preview unavailable on this device. Your download is ready."]
};
const HELP = new Set(["full","failed","processing","quota","nogpu","rate","signin","timeout"]);
const STEP = {wake:0,connect:0,upload:0,queued:1,analyzing:2,restoring:2,mixing:2,encoding:3,fetching:3};
const still = matchMedia("(prefers-reduced-motion: reduce)");
let lang = 0, panel = "pick", message = "", detail = "", file, stats, download;
let ctx, analyser, liveData, buffers, sources = [], gains, offset = 0, start = 0, ab = 1, frame, bars = [];
// deck 是右側目前顯示的內容：A、B 頻譜、截頻點與來源（demo、mine）
let deck = {kind:"demo"}, demo, probe = null, reveal = 1, ticket = 0, clockTimer;
const tr = id => copy[id][lang];
const hertz = v => Math.round(v).toLocaleString("en-US")+" Hz";
const signed = v => (v>0?"+":v<0?"−":"")+Math.abs(v);
const stamp = sec => buffers?.[0].duration<1 ? "0:0"+sec.toFixed(2) : Math.floor(sec/60)+":"+String(Math.floor(sec%60)).padStart(2,"0");
function show(id="", extra="") {
 message=id;detail=extra;$("status").textContent=id&&id!=="bypass" ? tr(id)+extra : "";
 $("status").classList.toggle("warn",panel==="pick"&&!!id);
 $("help").hidden=panel!=="pick"||!HELP.has(id);
}
function step(id){
 show(id);
 [...$("steps").children].forEach((li,i)=>{
  li.className=i<STEP[id]?"ok":i===STEP[id]?"now":"";
  if(i===STEP[id])li.setAttribute("aria-current","step");else li.removeAttribute("aria-current");
 });
}
function render() {
 document.documentElement.lang=lang?"en":"zh-Hant-TW";
 document.title="Air Restorer · "+(lang?"Restore missing highs":"伴奏高頻修復")+" | ScissorSound";
 $("lang").textContent=lang?"繁中":"English";$("lang").lang=lang?"zh-Hant":"en";
 document.querySelectorAll("[data-t]").forEach(el=>el.textContent=tr(el.dataset.t));
 ["pick","busy","result"].forEach(id=>$(id).hidden=panel!==id);
 $("card").dataset.panel=panel;
 $("title").textContent=tr(panel==="result"&&stats?.bypassed?"checked":panel);
 $("filename").textContent=file?file.name:tr("drop");$("busyname").textContent=file?.name||"";
 $("drop").classList.toggle("has",!!file);
 $("choose").textContent=tr(file?"changeFile":"choose");
 $("privacy").textContent=tr(!api?"offline":local?"local":"privacy");
 $("gpu").textContent=tr(local?"onlocal":"free");$("gpu").classList.toggle("on",panel==="busy");$("gpu").hidden=!api;
 $("again").hidden=panel!=="result";$("send").hidden=!file||!api;
 $("space").hidden=!api||local;
 if(api)$("space").href=$("helpspace").href=window.HF_SPACE_PAGE_URL||api+"/";
 $("helpspace").hidden=!api||local;
 if(stats){
  $("verdict").src="art/"+(stats.bypassed?"cloud-pale":"cloud-cobalt")+".webp";
  $("hz").textContent=stats.cutoff_hz?hertz(stats.cutoff_hz)+" ":"";
  $("diagnosis").textContent=tr(stats.bypassed?"bypass":"fixed");
  $("db").textContent=signed(stats.restored_band_db)+" dB";
  $("took").textContent=(stats.ai_seconds||0).toFixed(2)+tr("seconds");
  $("stats").hidden=!!stats.bypassed;
 }
 $("seek").ariaLabel=tr("seek");$("play").ariaLabel=tr(sources.length?"pause":"play");
 labelDeck();show(message,detail);
}
function labelDeck(){
 $("decktag").textContent=tr(deck.kind);
 $("deckname").textContent=deck.kind==="demo"?tr("demoname"):deck.name;
 $("bypass").hidden=!deck.bypassed;
 const s=deck.stats;
 $("match").hidden=!buffers||!s;
 if(s)$("match").textContent=s.lufs?.includes(null)||!s.lufs?tr("unity"):tr("match")+" "+signed(Math.min(...s.lufs).toFixed(1))+" LUFS";
 const cut=deck.cut?" "+hertz(deck.cut):"";
 $("printA").querySelector("canvas").ariaLabel=tr("dry")+cut;
 $("printB").querySelector("canvas").ariaLabel=tr("wet")+cut;
 $("curve").ariaLabel=tr("dry")+" / "+tr("wet")+cut;
}
$("lang").onclick=()=>{lang=1-lang;render()};

// ── 頻譜與試聽資料 ──
const decode=(data,rate)=>new OfflineAudioContext(1,1,rate).decodeAudioData(data);
const breathe=()=>new Promise(resolve=>setTimeout(resolve));
function paint(){
 Scope.print($("printA").querySelector("canvas"),deck,0);
 Scope.print($("printB").querySelector("canvas"),deck,1,reveal);
 draw();
}
function setDeck(next,audio){
 stop(true);deck=next;buffers=audio;offset=0;
 if(!audio){bars=[];$("duration").textContent="0:00"}
 $("player").inert=$("ab").inert=!audio;$("bench").classList.toggle("wait",!audio);
 if(audio){
  bars=Scope.peaks(audio[0]);$("seek").max=audio[0].duration;$("duration").textContent=stamp(audio[0].duration);
  switchTo(1);
 }
 labelDeck();
 reveal=deck.B&&deck.cut&&!still.matches?0:1;paint();
 if(!reveal){
  const from=performance.now(),mine=deck;
  const fall=now=>{
   if(deck!==mine)return;
   const t=Math.min(1,Math.max(0,(now-from-160)/520));reveal=1-(1-t)**3;
   Scope.print($("printB").querySelector("canvas"),deck,1,reveal);
   if(t<1)requestAnimationFrame(fall);
  };
  requestAnimationFrame(fall);
 }
}
async function loadDemo(){
 try{
  const audio=await Promise.all(["before","after"].map(async n=>{
   const r=await fetch("../assets/audio/air-"+n+".mp3");if(!r.ok)throw Error();
   return decode(await r.arrayBuffer(),44100);
  }));
  // 14,992 Hz 與響度都是這兩個示範檔的實測值。
  const s={lufs:[-18.4,-18.3],preview_gain_db:[0,-.1]};
  const A=Scope.analyze(audio[0]);await breathe();const B=Scope.analyze(audio[1],-.1);
  demo=[{kind:"demo",A,B,cut:14992,stats:s},audio];
  if(deck.kind==="demo")setDeck(...demo);
 }catch{} // 沒有示範音檔時，工作區保持空白，不影響修復
}
async function choose(f){
 if(!f||panel!=="pick")return;
 const mine=++ticket;
 file=null;show();
 if(!f.size||!(/\.(wav|flac|mp3)$/i.test(f.name)))show("format");
 else if(f.size>25*1024**2)show("size");
 else file=f;
 render();
 if(!file){if(deck.kind!=="demo")home();return}
 setDeck({kind:"mine",name:f.name});
 // 先在瀏覽器畫出原音頻譜。這一步失敗也能照常上傳，由伺服器判斷格式。
 try{
  const audio=await decode(await f.arrayBuffer(),48000);
  if(mine!==ticket)return;
  if(panel==="pick"&&(audio.duration>301||audio.duration<.49)){file=null;show("duration");render();home();return}
  const A=Scope.analyze(audio);
  if(mine===ticket&&!deck.B){deck.A=A;bars=Scope.peaks(audio);$("duration").textContent=stamp(audio.duration);paint()}
 }catch{}
}
function home(){if(demo)setDeck(...demo);else setDeck({kind:"demo"})}
$("file").onchange=e=>{choose(e.target.files[0]);e.target.value=""};
$("drop").onclick=()=>$("file").click();
for(const type of ["dragover","dragleave","drop"]) $("drop").addEventListener(type,e=>{
 e.preventDefault();$("drop").classList.toggle("over",type==="dragover");
 if(type==="drop")choose(e.dataTransfer.files[0]);
});

// ── 連線 ──
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function classify(message,status=0){
 const s=String(message).toLowerCase();
 if(/quota|credit|daily limit|exceeded your/.test(s))return "quota";
 if(status===413||/too large|file size|size limit/.test(s))return "size";
 if(/queue|busy|capacity/.test(s))return "full";
 if(status===429)return "rate";
 if(status===401||status===403)return "signin";
 if(/duration|time limit|timed out|timeout/.test(s))return "timeout";
 if(status===404)return "expired";
 return local?"localhost":"failed";
}
async function request(path,options={},timeout=120000){
 let response;
 try{
  response=await fetch(api+"/gradio_api"+path,{...options,credentials:"omit",
      cache:"no-store",signal:AbortSignal.timeout(timeout)});
 }catch(e){throw classify(e.name)}
 if(!response.ok)throw classify(await response.text(),response.status);
 return response;
}
async function wake(){
 const tries=local?2:15;
 for(let n=0;n<tries;n++){
  try{
   const info=await (await request("/info",{},12000)).json();
   if(info.named_endpoints?.["/restore"])return;
  }catch(e){if(["signin","rate","quota"].includes(e))throw e}
  if(n+1<tries)await sleep(local?500:4000);
 }
 throw local?"localhost":"failed";
}
async function processTrack(){
 const form=new FormData();
 const name="track."+file.name.split(".").pop().toLowerCase();
 form.append("files",file,name);
 const [path]=await (await request("/upload",{method:"POST",body:form},180000)).json();
 if(!path)throw "format";
 step("queued");
 // Only submit once. Retries could double-charge the visitor's GPU quota.
 const submission=await request("/call/restore",{method:"POST",headers:{"Content-Type":"application/json"},
   body:JSON.stringify({data:[{path,orig_name:name,meta:{_type:"gradio.FileData"}}]})});
 const {event_id}=await submission.json();
 if(!event_id)throw "failed";
 const events=await request("/call/restore/"+encodeURIComponent(event_id),{},local?7200000:1200000);
 const reader=events.body.pipeThrough(new TextDecoderStream()).getReader();
 let pending="",started=false;
 try{
  for(;;){
   const {done,value}=await reader.read();
   if(done)throw "failed";
   pending+=value;
   const frames=pending.split(/\r?\n\r?\n/);pending=frames.pop();
   for(const frame of frames){
    const type=frame.match(/^event:\s*(\w+)/m)?.[1];
    if(!type||type==="heartbeat")continue;
    const text=frame.split(/\r?\n/).filter(line=>line.startsWith("data:")).map(line=>line.slice(5)).join("\n");
    if(type==="error"){
     const code=classify(text);
     throw code==="failed"&&!started?"nogpu":code; // ZeroGPU 沒分到時，Gradio 只會回空的 error
    }
    const out=JSON.parse(text);
    const info=out?.[0];
    if(info?.stage==="error")throw info.error;
    if(type==="complete"){
     if(info?.stage!=="done"||!out[2])throw "processing";
     return out;
    }
    if(info?.stage)started=true;
    if(info?.cutoff_hz&&!deck.cut){deck.cut=info.cutoff_hz;$("detect").textContent=hertz(info.cutoff_hz);paint()}
    const progress={analyzing:5,restoring:15,mixing:85,encoding:93}[info?.stage];
    if(progress){
     $("progress").value=progress;
     step(info.stage);
    }
   }
  }
 }finally{await reader.cancel().catch(()=>{})}
}
function audioFile(obj){
 const url=new URL(obj.url,api);
 if(url.origin!==new URL(api).origin||!url.pathname.startsWith("/gradio_api/file="))throw "failed";
 return request(url.pathname.slice("/gradio_api".length),{},180000);
}
$("send").onclick=async()=>{
 if(!file||!api||panel!=="pick")return;
 panel="busy";$("detect").textContent="";$("progress").removeAttribute("value");step(local?"connect":"wake");render();
 deck.cut=null;stop();paint();
 const began=Date.now(),tick=()=>{const s=Math.floor((Date.now()-began)/1000);$("elapsed").textContent=Math.floor(s/60)+":"+String(s%60).padStart(2,"0")};
 tick();clockTimer=setInterval(tick,1000);
 try{
  await wake();
  step("upload");
  const out=await processTrack();
  stats=out[0];
  step("fetching");$("progress").value=100;
  const blob=await (await audioFile(out[2])).blob();
  if(await blob.slice(0,4).text()!=="RIFF")throw "failed";
  download=URL.createObjectURL(blob);$("download").href=download;
  $("download").download=file.name.replace(/\.[^.]+$/,"")+"-Air-Restorer.wav";
  let next,audio,note=stats.bypassed?"bypass":"";
  try{
   const b=await decode(await blob.arrayBuffer(),stats.sr);
   // Space A is already matched. Apply only B gain to the raw PCM24 download.
   const a=await decode(await (await audioFile(out[3])).arrayBuffer(),stats.sr);
   if(a.length!==b.length)throw Error();
   const A=Scope.analyze(a);await breathe();
   next={kind:"mine",name:file.name,A,B:Scope.analyze(b,stats.preview_gain_db[1]),cut:stats.cutoff_hz,bypassed:stats.bypassed,stats};
   audio=[a,b];
  }catch{note="preview"}
  panel="result";show(note);render();
  if(audio)setDeck(next,audio);
 }catch(err){stats=null;panel="pick";show(typeof err==="string"&&Object.hasOwn(copy,err)?err:classify(err))}
 clearInterval(clockTimer);render();
};

// ── 播放器 ──
function draw(){
 cancelAnimationFrame(frame);
 const long=buffers?.[0].duration||1;
 const now=sources.length?Math.min(long,Math.max(0,ctx.currentTime-start)):offset;
 $("pos").textContent=stamp(now);$("seek").value=now;
 $("bench").style.setProperty("--at",now/long);
 Scope.wave($("wave"),bars,now/long);
 let live=null;
 if(sources.length){analyser.getFloatFrequencyData(liveData);live={data:liveData,hz:ctx.sampleRate/Scope.N}}
 const hit=Scope.curve($("curve"),deck,ab,live,probe);
 $("probe").textContent=hit?(hit.hz/1000).toFixed(1)+" kHz　"+hit.values.map((v,i)=>"AB"[i]+" "+signed(Math.round(v))+" dB").join("　"):"";
 if(sources.length)frame=requestAnimationFrame(draw);
}
const level=i=>10**((i===0?0:deck.stats.preview_gain_db[1])/20);
function switchTo(index){
 ab=index;$("bench").dataset.ab=index?"b":"a";
 ["dry","wet"].forEach((id,i)=>{
  $(id).setAttribute("aria-pressed",String(ab===i));
  if(sources.length)gains[i].gain.setTargetAtTime(i===ab?level(i):0,ctx.currentTime,.006);
 });
 if(!sources.length)draw();
}
function stop(end=false){
 if(sources.length)offset=end?0:Math.max(0,ctx.currentTime-start);
 for(const s of sources){s.onended=null;s.stop();s.disconnect()}
 for(const g of gains||[])g.disconnect();
 gains=null;sources=[];$("bench").classList.remove("playing");$("play").ariaLabel=tr("play");
 draw();
}
function play(){
 if(offset>=buffers[0].duration)offset=0;
 const when=ctx.currentTime+.025;start=when-offset;
 gains=buffers.map((_,i)=>{
  const g=ctx.createGain();g.gain.value=i===ab?level(i):0;
  g.connect(analyser);return g;
 });
 sources=buffers.map((buffer,i)=>{
  const s=ctx.createBufferSource();s.buffer=buffer;s.connect(gains[i]);s.start(when,offset);return s;
 });
 sources[0].onended=()=>stop(true);$("bench").classList.add("playing");$("play").ariaLabel=tr("pause");draw();
}
$("play").onclick=async()=>{
 if(sources.length)return stop();
 if(!buffers)return;
 try{
  if(ctx?.sampleRate!==buffers[0].sampleRate){
   ctx?.close();ctx=new AudioContext({sampleRate:buffers[0].sampleRate});
   analyser=ctx.createAnalyser();analyser.fftSize=Scope.N;analyser.smoothingTimeConstant=.72;
   liveData=new Float32Array(analyser.frequencyBinCount);analyser.connect(ctx.destination);
  }
  await ctx.resume();if(buffers&&!sources.length)play();
 }catch{show("preview")}
};
function seek(next){
 const running=sources.length;
 stop();offset=next;if(running)play();else draw();
}
$("seek").oninput=e=>seek(Number(e.target.value));
$("dry").onclick=()=>switchTo(0);$("wet").onclick=()=>switchTo(1);
["printA","printB"].forEach((id,i)=>$(id).onclick=e=>{
 if(!buffers)return;
 const r=$(id).getBoundingClientRect(),at=(e.clientX-r.left-Scope.GUTTER)/(r.width-Scope.GUTTER-Scope.PAD);
 switchTo(i);if(at>=0&&at<1)seek(at*buffers[0].duration);
});
$("curve").onpointermove=e=>{probe=e.offsetX;if(!sources.length)draw()};
$("curve").onpointerleave=()=>{probe=null;if(!sources.length)draw()};
$("again").onclick=()=>{
 ticket++;stats=null;file=null;panel="pick";home();
 URL.revokeObjectURL(download);$("download").removeAttribute("href");show();render();$("drop").focus();
};

// ── Star 小紙條：下載照常開始，稍後才跳出。按過 Star 不再出現，關掉則隔 7 天 ──
const STAR_KEY="air-star-v1",STAR_REST=7*864e5;
let starNote,starTimer;
try{starNote=JSON.parse(localStorage.getItem(STAR_KEY))}catch{}
function starSave(state){
 if(starNote?.state==="starred")return;
 starNote={state,at:Date.now()};
 try{localStorage.setItem(STAR_KEY,JSON.stringify(starNote))}catch{} // 無法儲存時，這次開啟期間仍有效
}
function starAsk(){
 if(starNote?.state==="starred"||Date.now()-(starNote?.at||0)<STAR_REST)return;
 clearTimeout(starTimer);starTimer=setTimeout(()=>{if(!$("star").open)$("star").showModal()},400);
}
for(const id of ["download","windows","helpwin"])$(id).addEventListener("click",starAsk);
$("stargo").onclick=()=>{starSave("starred");$("star").close()};
$("starlater").onclick=()=>$("star").close();
$("star").onclose=()=>starSave("dismissed");
let onBackdrop=false; // 尚未支援 closedby 的瀏覽器用
$("star").onpointerdown=e=>{onBackdrop=e.target===$("star")};
$("star").onclick=e=>{if(onBackdrop&&e.target===$("star"))$("star").close()};

new ResizeObserver(paint).observe($("bench"));
document.fonts.ready.then(paint);
for(const img of Object.values(Scope.art))img.addEventListener("load",paint);
$("player").inert=true;render();loadDemo();
