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
  const applyTokens=(tokens?:Record<string,string>)=>{
    if(!tokens||typeof tokens!=="object")return;
    const style=document.documentElement.style;
    for(const [k,v] of Object.entries(tokens)){
      if(/^--wg-[a-z0-9-]+$/.test(k)&&typeof v==="string")style.setProperty(k,v);
    }
  };
  const theme=()=>{
    document.documentElement.dataset.theme=data.theme;
    document.documentElement.style.colorScheme=data.theme;
    applyTokens(data.themeTokens);
  };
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
    // Chromium reports a ResizeObserver callback that changes layout as an error. It is harmless: a real loop
    // would flood the port and be killed as such.
    addEventListener("error",e=>e instanceof ErrorEvent&&!/^ResizeObserver loop/.test(e.message)&&send({type:"error",message:e.message||"Resource error"}),true);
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
      if(m.type==="theme" && (data.theme!==m.theme || m.tokens)){data.theme=m.theme;if(m.tokens)data.themeTokens=m.tokens;theme();themes.forEach(cb=>cb(data.theme))}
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
    <style>:root{--wg-bg:#fffefa;--wg-surface:#f7f6f2;--wg-sunken:#ece9e1;--wg-text:#1d1c19;--wg-muted:#514f48;--wg-faint:#6c685f;--wg-border:#e4e1d9;--wg-border-strong:#cdc9bf;--wg-accent:#b84222;--wg-accent-soft:rgba(184,66,34,0.09);--wg-success:#276e52;--wg-danger:#b54139;--wg-warning:#895917;--wg-info:#3d699e;--wg-font-sans:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei","Noto Sans CJK SC",system-ui,sans-serif;--wg-font-serif:"Iowan Old Style","Charter","Georgia","Noto Serif CJK SC","Songti SC",serif;--wg-font-mono:"SF Mono","JetBrains Mono",ui-monospace,Menlo,Consolas,monospace;--wg-radius:10px}
    :root[data-theme=dark]{--wg-bg:#1f2024;--wg-surface:#25272c;--wg-sunken:#18191c;--wg-text:#e4e2dc;--wg-muted:#a3a19a;--wg-faint:#8c8a83;--wg-border:#2b2d33;--wg-border-strong:#3b3e46;--wg-accent:#f18a6a;--wg-accent-soft:rgba(212,101,69,0.14);--wg-success:#70bd99;--wg-danger:#ed837c;--wg-warning:#c99647;--wg-info:#89b5eb}
    html{height:100%;color:var(--wg-text);font:15px/1.55 var(--wg-font-sans);-webkit-font-smoothing:antialiased}
    body{margin:0;min-height:100%;background:var(--wg-bg)}${styles.join("\n")}</style>
    <script type="importmap">${JSON.stringify({imports}).replaceAll("<","\\u003c")}</script>${html}`);
  document.close();
}
addEventListener("message",e=>{
  if(e.source!==parent || !e.ports[0]||e.data?.v!==2)return;
  try{boot(e.data.artifact,e.ports[0])}catch(err){e.ports[0].postMessage({type:"error",message:String(err)})}
},{once:true});
