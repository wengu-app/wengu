import {SHORTCUT_KEYS,type Artifact,type ArtifactPhase,type ArtifactTheme,type WenguArtifactBridge} from "../component-api.ts";
import {FRAME_CSP} from "./policy.ts";

function boot(data:Artifact,port:MessagePort){
  const send=port.postMessage.bind(port);
  const urls=new Set<string>();
  function make(blob:Blob){
    const url=URL.createObjectURL(blob);
    urls.add(url);
    return url;
  }
  const imports:Record<string,string>=Object.create(null);
  const styles:string[]=[];
  for(const lib of data.libraries??[]){
    for(const [name,source] of Object.entries(lib.modules)){
      const url=make(new Blob([source],{type:"text/javascript"}));
      imports[name]=url;
      imports[name.replace(lib.id,lib.id+"@"+lib.version)]=url;
    }
    styles.push(...lib.styles??[]);
  }
  const assets=new Map(Object.entries(data.assets??{}).map(([name,file])=>{
    const blob=file instanceof Blob?file:new Blob([file]);
    return [name,{blob,url:make(blob)}] as const;
  }));
  const html=data.html.replace(/<script\b[^>]*\btype\s*=\s*["']?importmap["']?[^>]*>([\s\S]*?)<\/script\s*>/gi,(_,json)=>{
    for(const [key,value] of Object.entries(JSON.parse(json).imports??{})){
      const target=imports[String(value)]??assets.get(String(value))?.url;
      if(target && !imports[key])imports[key]=target;
    }
    return "";
  }).replace(/^\s*<!doctype[^>]*>/i,"");
  const phases=new Set<(p:ArtifactPhase)=>void>(),themes=new Set<(t:ArtifactTheme)=>void>();
  let seed=2166136261,active=false,finished=false;
  for(const ch of data.seed)seed=Math.imul(seed^ch.charCodeAt(0),16777619);
  const bridge:WenguArtifactBridge={
    apiVersion:2,context:data.context,seed:data.seed,props:Object.freeze(data.props),
    get note(){return Object.freeze({...data.note,back:data.phase==="reveal"?data.note.back:""})},
    get phase(){return data.phase},get theme(){return data.theme},
    random(){
      let x=seed=(seed+0x6d2b79f5)|0;
      x=Math.imul(x^(x>>>15),x|1);
      x^=x+Math.imul(x^(x>>>7),x|61);
      return ((x^(x>>>14))>>>0)/4294967296;
    },
    onPhaseChange(cb){phases.add(cb);return ()=>phases.delete(cb)},
    onThemeChange(cb){themes.add(cb);return ()=>themes.delete(cb)},
    hasAsset:name=>assets.has(name),assetUrl:name=>assets.get(name)?.url??null,
    async assetBytes(name){const a=assets.get(name);if(!a)throw Error("Unknown asset");return a.blob.arrayBuffer()},
    setHeight(height){if(Number.isFinite(height))send({type:"resize",height})},
    requestReveal(){if(data.phase==="question")send({type:"reveal-request"})},
    reportInteraction(result){
      if(finished || !result || !["correct","incorrect","completed"].includes(result.outcome))return;
      if(result.score!==undefined&&!(Number.isFinite(result.score)&&result.score>=0&&result.score<=1))return;
      const json=JSON.stringify(result.response);
      if(json && json.length>16384)return;
      finished=true;active=false;
      send({type:"result",result:{outcome:result.outcome,score:result.score,response:json?JSON.parse(json):undefined,
        detail:typeof result.detail==="string"?result.detail.slice(0,1024):undefined,
        autoRate:data.context==="review" && data.phase==="question" && data.capabilities?.autoRate===true && result.autoRate===true}});
    },
  };
  const contexts=new Set<WebGLRenderingContext>();
  const audio=new Set<AudioContext>();
  const cleanup=()=>{
    for(const gl of contexts)gl.getExtension("WEBGL_lose_context")?.loseContext();
    for(const ctx of audio)void ctx.close().catch(()=>{});
    for(const url of urls)URL.revokeObjectURL(url);
    urls.clear();contexts.clear();audio.clear();
  };
  const theme=()=>{document.documentElement.dataset.theme=data.theme;document.documentElement.style.colorScheme=data.theme};
  function install(){
    Reflect.deleteProperty(window,"__wgBoot");
    Object.defineProperty(window,"wengu",{value:Object.freeze(bridge)});
    const proto=HTMLCanvasElement.prototype;
    proto.getContext=new Proxy(proto.getContext,{apply(fn,target,args){
      const context=Reflect.apply(fn,target,args);
      if(context && /webgl/.test(args[0]))contexts.add(context);
      return context;
    }});
    for(const name of ["RTCPeerConnection","webkitRTCPeerConnection","WebTransport","Worker","SharedWorker"])
      Object.defineProperty(window,name,{value:undefined,configurable:false});
    if(window.AudioContext){
      const C=new Proxy(AudioContext,{construct(fn,args){
        const ctx=new fn(...args);
        audio.add(ctx);
        if(data.context==="verify"){
          void ctx.suspend();
          Object.defineProperty(ctx,"resume",{value:async()=>{}});
        }
        return ctx;
      }});
      Object.assign(window,{AudioContext:C,webkitAudioContext:C});
    }
    if(data.context==="verify"){
      Object.defineProperty(HTMLMediaElement.prototype,"play",{value:async()=>{}});
      document.addEventListener("play",e=>{if(e.target instanceof HTMLMediaElement){e.target.muted=true;e.target.pause()}},true);
    }
    addEventListener("pagehide",cleanup,{once:true});
    addEventListener("error",e=>e instanceof ErrorEvent&&send({type:"error",message:e.message||"Resource error"}),true);
    addEventListener("unhandledrejection",e=>send({type:"error",message:String(e.reason)}));
    // Only this bootstrap owns the private port. Synthetic DOM events cannot
    // provide the trusted input signal used by the host's grading policy.
    for (const type of ["pointerdown","keydown","touchstart","click"]) {
      addEventListener(type,event=>{
        if (event.isTrusted) send({type:"user-input"});
      },true);
    }
    addEventListener("keydown",event=>{
      if(event.isTrusted!==true||event.metaKey||event.ctrlKey||event.altKey||event.isComposing)return;
      if(event.code==="Escape" && active){active=false;send({type:"exit"});return}
      if(active && data.capabilities?.capturesKeys?.includes(event.code))return;
      if((event.target as Element)?.closest?.("input,textarea,select,[contenteditable=true]"))return;
      if(!(SHORTCUT_KEYS as readonly string[]).includes(event.code))return;
      event.stopImmediatePropagation();event.preventDefault();
      if(!event.repeat)send({type:"shortcut",code:event.code});
    },true);
    const getData=Object.getOwnPropertyDescriptor(MessageEvent.prototype,"data")!.get!;
    port.onmessage=event=>{
      const m=getData.call(event);
      if(m.type==="confirm-document")send({type:"document-active"});
      if(m.type==="ping")send({type:"pong"});
      if(m.type==="destroy")cleanup();
      if(m.type==="focus")active=m.active && data.phase==="question" && !finished;
      if(m.type==="theme" && data.theme!==m.theme){data.theme=m.theme;theme();themes.forEach(cb=>cb(data.theme))}
      if(m.type==="phase" && data.phase!==m.phase){
        data.phase=m.phase;active=false;phases.forEach(cb=>cb(data.phase));
        requestAnimationFrame(()=>send({type:"phase",phase:data.phase}));
      }
    };
    theme();
    addEventListener("load",()=>requestAnimationFrame(()=>{
      if(!document.body?.innerText.trim()&&!document.querySelector("canvas,svg,img,video,math"))send({type:"error",message:"Empty Artifact"});
      else send({type:"ready"});
    }),{once:true});
  }
  document.open();
  Object.assign(window,{__wgBoot:install});
  document.write(`<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${FRAME_CSP}">
    <meta name="referrer" content="no-referrer"><script>__wgBoot()</script>
    <style>:root{--wg-bg:#fafaf9;--wg-surface:#fff;--wg-text:#19242c;--wg-muted:#65727c;--wg-border:#d9dfe3;--wg-accent:#12746a;--wg-success:#137341;--wg-danger:#c54330;--wg-warning:#a35d00}
    :root[data-theme=dark]{--wg-bg:#13171d;--wg-surface:#1e252e;--wg-text:#eef3f6;--wg-muted:#adbbc6;--wg-border:#36414c;--wg-accent:#66dac1;--wg-success:#71d598;--wg-danger:#ff9285;--wg-warning:#eeb96b}
    html,body{margin:0;height:100%;color:var(--wg-text);background:var(--wg-bg);font:15px system-ui}${styles.join("\n")}</style>
    <script type="importmap">${JSON.stringify({imports}).replaceAll("<","\\u003c")}</script>${html}`);
  document.close();
}
addEventListener("message",e=>{
  if(e.source!==parent || !e.ports[0]||e.data?.v!==2)return;
  try{boot(e.data.artifact,e.ports[0])}catch(err){e.ports[0].postMessage({type:"error",message:String(err)})}
},{once:true});
