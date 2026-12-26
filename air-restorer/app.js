// SPDX-License-Identifier: AGPL-3.0-only
"use strict";
const $ = id => document.getElementById(id);
const api = (window.HF_SPACE_API_URL || "").replace(/\/+$/, "");
const local = /^http:\/\/127\.0\.0\.1(:\d+)?$/.test(api);
const copy = {
 studio:["翻唱錄音室","Cover Studio"], headline:["把伴奏裡消失的高頻補回來。","Bring the highs back to your backing track."],
 lead:["先找出壓縮留下的截頻點，再用 Overtone 推估缺少的高頻。前後音量配平，讓你聽清楚差別。","Find where compression cut off the highs. Overtone estimates the missing frequencies so you can compare both versions at matched loudness."],
 pick:["挑一首伴奏","Pick a track"], busy:["修復中","Restoring"], result:["聽聽差別","Hear the difference"],
 drop:["把音檔拖到這裡","Drop your track here"], choose:["選擇音檔","Choose a file"], changeFile:["重新選檔","Change file"],
 limits:["最長 5 分鐘・25 MiB 以內・44.1 或 48 kHz","Up to 5 min · 25 MiB · 44.1 or 48 kHz"],
 privacy:["按下修復才會將音檔傳到 Hugging Face Space。暫存約 10 分鐘。請只上傳可分享的內容。","Only Restore sends audio to Hugging Face Spaces. Files are cleared after about 10 minutes. Only upload audio you can share."],
 local:["本機預覽。按下修復才會傳到本機伺服器，暫存約 10 分鐘。","Local preview. Restore sends audio to this computer only. Files expire after about 10 minutes."],
 offline:["線上版尚未啟用。可先下載 Windows 版，或啟動本機預覽。","Online processing is not configured. Try the Windows version or start the local preview."],
 send:["上傳並修復 ↗","Upload & restore ↗"], wait:["處理較長的音檔需要一些時間，請保持分頁開啟。","Longer tracks may take a while. Keep this tab open."],
 edge:["截頻點","Cutoff"], change:["截頻以上能量變化","High-band change"], dry:["A　原音","A　Original"], wet:["B　修復後","B　Restored"],
 download:["下載 24 位元 WAV ↓","Download 24-bit WAV ↓"], again:["換一首","New track"],
 win:["下載 Windows 離線版 ↓","Download for Windows ↓"], space:["直接開啟 Space ↗","Open Space ↗"], credits:["素材與授權","Credits"],
 play:["播放","Play"], pause:["暫停","Pause"], seek:["播放位置","Playback position"], match:["等響度試聽","Loudness matched"], unity:["原始音量","Unity gain"],
 wake:["正在喚醒免費 Space，第一次可能要等幾分鐘。","Waking up the Space. The first run can take a few minutes."], connect:["正在連接本機服務…","Connecting to the local server…"],
 upload:["上傳中…","Uploading…"], queued:["已送出，等待處理…","Submitted. Waiting in the queue…"], analyzing:["偵測截頻點…","Detecting cutoff…"], analyzed:["分析完成","Analyzed"],
 loading:["載入 Overtone 模型…","Loading Overtone…"], restoring:["補回高頻…","Restoring highs…"], mixing:["混合高頻…","Mixing highs…"], encoding:["配平試聽音量，輸出 WAV…","Matching loudness and encoding WAV…"], fetching:["準備試聽…","Preparing preview…"],
 bypass:["沒有偵測到明顯截斷，已略過高頻修復。","No clear cutoff detected. High-frequency processing was skipped."],
 size:["檔案太大，請選 25 MiB 以內的檔案。","Please choose a file up to 25 MiB."],
 duration:["請選擇 0.5 秒至 5 分鐘的音檔。","Choose a track between 0.5 seconds and 5 minutes."],
 format:["請選可讀取的單聲道或立體聲 WAV、FLAC 或 MP3，取樣率為 44.1 或 48 kHz。","Choose a readable mono or stereo WAV, FLAC or MP3 at 44.1 or 48 kHz."],
 full:["佇列已滿，請稍後再試，或使用 Windows 版。","The queue is full. Try again later or use the Windows app."],
 failed:["連線失敗。請稍後再試，或直接開啟 Space。","Connection lost. Try again or open the Space directly."],
 localhost:["請先啟動本機後端，再按修復重試。","Start the local server and try again."],
 expired:["檔案已過期，請重新上傳。","The files expired. Please upload again."], processing:["修復失敗，請再試一次或使用 Windows 版。","Processing failed. Please retry or use the Windows app."],
 quota:["GPU 額度不足。可到 Hugging Face 登入後再試，或改用 Windows 版。","GPU quota is low. Sign in on Hugging Face or try the Windows app."],
 rate:["請求太頻繁，請稍後再試或直接開啟 Space。","Too many requests. Retry later or open the Space."],
 signin:["請直接開啟 Space 確認存取權限。","Open the Space directly to check access."],
 timeout:["處理逾時，請改用短一點的片段。","Time limit reached. Try a shorter clip."],
 gpu:["等候 ZeroGPU 分配或修復中，請保持分頁開啟。","Waiting for ZeroGPU or restoring. Keep this tab open."],
 preview:["此裝置無法試聽，仍可下載修復檔。","Preview unavailable on this device. Your download is ready."]
};
let lang = 0, panel = "pick", message = "", detail = "", file, stats, download;
let ctx, buffers, sources = [], gains, offset = 0, start = 0, ab = 1, frame, peaks = [];
const tr = id => copy[id][lang];
const stamp = sec => buffers?.[0].duration<1 ? "0:0"+sec.toFixed(2) : Math.floor(sec/60)+":"+String(Math.floor(sec%60)).padStart(2,"0");
function show(id="", extra="") {
 message=id;detail=extra;$("status").textContent=id ? tr(id)+extra : "";
}
function render() {
 document.documentElement.lang=lang?"en":"zh-Hant-TW";
 document.title="Air Restorer · "+(lang?"Restore missing highs":"伴奏高頻修復")+" | ScissorSound";
 $("lang").textContent=lang?"繁中":"English";$("lang").lang=lang?"zh-Hant":"en";
 document.querySelectorAll("[data-t]").forEach(el=>el.textContent=tr(el.dataset.t));
 ["pick","busy","result"].forEach((id,i)=>{ $(id).hidden=panel!==id; if(panel===id)$("step").textContent="0"+(i+1) });
 $("title").textContent=tr(panel);
 $("filename").textContent=file?file.name:tr("drop");
 $("choose").textContent=tr(file?"changeFile":"choose");
 $("privacy").textContent=tr(!api?"offline":local?"local":"privacy");
 $("again").hidden=panel!=="result";$("send").hidden=!file||!api;
 $("space").hidden=!api||local;if(api)$("space").href=window.HF_SPACE_PAGE_URL||api+"/";
 $("seek").ariaLabel=tr("seek");$("play").ariaLabel=tr(sources.length?"pause":"play");
 $("match").textContent=tr(stats?.lufs?.includes(null)?"unity":"match");
 show(message,detail);
}
$("lang").onclick=()=>{lang=1-lang;render()};
function choose(f){
 if(!f||panel!=="pick")return;
 file=null;show();
 if(!f.size||!(/\.(wav|flac|mp3)$/i.test(f.name)))show("format");
 else if(f.size>25*1024**2)show("size");
 else {
  file=f;
 }
 render();
}
$("file").onchange=e=>{choose(e.target.files[0]);e.target.value=""};
$("drop").onclick=()=>$("file").click();
for(const type of ["dragover","dragleave","drop"]) $("drop").addEventListener(type,e=>{
 e.preventDefault();$("drop").classList.toggle("over",type==="dragover");
 if(type==="drop")choose(e.dataTransfer.files[0]);
});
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
 show("queued");
 // Only submit once. Retries could double-charge the visitor's GPU quota.
 const submission=await request("/call/restore",{method:"POST",headers:{"Content-Type":"application/json"},
   body:JSON.stringify({data:[{path,orig_name:name,meta:{_type:"gradio.FileData"}}]})});
 const {event_id}=await submission.json();
 if(!event_id)throw "failed";
 const events=await request("/call/restore/"+encodeURIComponent(event_id),{},local?7200000:1200000);
 const reader=events.body.pipeThrough(new TextDecoderStream()).getReader();
 let pending="";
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
    if(type==="error")throw classify(text);
    const out=JSON.parse(text);
    const info=out?.[0];
    if(info?.stage==="error")throw info.error;
    if(type==="complete"){
     if(info?.stage!=="done"||!out[2])throw "processing";
     return out;
    }
    if(info?.cutoff_hz)$("detect").textContent=info.cutoff_hz+" Hz";
    const progress={analyzing:5,restoring:15,mixing:85,encoding:93}[info?.stage];
    if(progress){
     $("progress").value=progress;
     show(info.stage==="restoring"&&!local?"gpu":info.stage);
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
 panel="busy";$("detect").textContent="";$("progress").removeAttribute("value");show(local?"connect":"wake");render();
 try{
  await wake();
  show("upload");
  const out=await processTrack();
  stats=out[0];
  show("fetching");$("progress").value=100;
  const blob=await (await audioFile(out[2])).blob();
  if(await blob.slice(0,4).text()!=="RIFF")throw "failed";
  download=URL.createObjectURL(blob);$("download").href=download;
  $("download").download=file.name.replace(/\.[^.]+$/,"")+"-Air-Restorer.wav";
  $("hz").textContent=stats.cutoff_hz?stats.cutoff_hz+" Hz":"—";
  $("db").textContent=(stats.restored_band_db>0?"+":"")+stats.restored_band_db+" dB";
  show(stats.bypassed?"bypass":"");$("player").hidden=true;
  try{
   ctx ||= new AudioContext({sampleRate:stats.sr});
   const b=await ctx.decodeAudioData(await blob.arrayBuffer());
   // Space A is already matched. Apply only B gain to the raw PCM24 download.
   const a=await ctx.decodeAudioData(await (await audioFile(out[3])).arrayBuffer());
   if(a.length!==b.length)throw Error();
   buffers=[a,b];setup();$("player").hidden=false;
  }catch{show("preview")}
  panel="result";
 }catch(err){panel="pick";show(typeof err==="string"&&Object.hasOwn(copy,err)?err:classify(err))}
 render();
};
function setup(){
 offset=0;ab=1;switchTo(1);
 $("seek").max=buffers[0].duration;$("duration").textContent=stamp(buffers[0].duration);
 const samples=buffers[0].getChannelData(0);
 peaks=Array.from({length:120},(_,i)=>{
  let p=0;
  for(let j=Math.floor(i*samples.length/120);j<(i+1)*samples.length/120;j++)p=Math.max(p,Math.abs(samples[j]));
  return p;
 });
 const max=Math.max(.001,...peaks);peaks=peaks.map(p=>Math.max(4,p*88/max));draw();
}
function draw(){
 const now=sources.length?Math.min(buffers[0].duration,Math.max(0,ctx.currentTime-start)):offset;
 $("pos").textContent=stamp(now);$("seek").value=now;
 const c=document.querySelector("canvas").getContext("2d");
 c.clearRect(0,0,720,96);
 peaks.forEach((p,i)=>{c.fillStyle=i<120*now/buffers[0].duration?"#c32b20":"#191815";c.fillRect(6*i,(96-p)/2,4,p)});
 if(sources.length)frame=requestAnimationFrame(draw);
}
function switchTo(index){
 ab=index;
 ["dry","wet"].forEach((id,i)=>{
  $(id).setAttribute("aria-pressed",String(ab===i));
  if(sources.length)gains[i].gain.setTargetAtTime(i===ab?10**((i===0?0:stats.preview_gain_db[1])/20):0,ctx.currentTime,.006);
 });
}
function stop(end=false){
 if(sources.length)offset=end?0:Math.max(0,ctx.currentTime-start);
 for(const s of sources){s.onended=null;s.stop();s.disconnect()}
 for(const g of gains||[])g.disconnect();
 sources=[];cancelAnimationFrame(frame);$("play").textContent="▶";$("play").ariaLabel=tr("play");
 if(buffers)draw();
}
function play(){
 if(offset>=buffers[0].duration)offset=0;
 const when=ctx.currentTime+.025;start=when-offset;
 gains=buffers.map((_,i)=>{
  const g=ctx.createGain();g.gain.value=i===ab?10**((i===0?0:stats.preview_gain_db[1])/20):0;
  g.connect(ctx.destination);return g;
 });
 sources=buffers.map((buffer,i)=>{
  const s=ctx.createBufferSource();s.buffer=buffer;s.connect(gains[i]);s.start(when,offset);return s;
 });
 sources[0].onended=()=>stop(true);$("play").textContent="Ⅱ";$("play").ariaLabel=tr("pause");draw();
}
$("play").onclick=async()=>{
 if(sources.length)return stop();
 try{await ctx.resume();if(buffers&&!sources.length)play()}catch{show("preview")}
};
$("seek").oninput=e=>{
 const next=Number(e.target.value),running=sources.length;
 stop();offset=next;if(running)play();else draw();
};
$("dry").onclick=()=>switchTo(0);$("wet").onclick=()=>switchTo(1);
$("again").onclick=()=>{
 stop(true);buffers=null;stats=null;file=null;panel="pick";
 URL.revokeObjectURL(download);$("download").removeAttribute("href");show();render();$("drop").focus();
};
render();
