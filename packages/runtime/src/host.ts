import {type Artifact,type ArtifactPhase,type ArtifactTheme,type ReviewResult,type ShortcutKey,SHORTCUT_KEYS} from "./component-api.ts";
import {checkHostNavigationProtection} from "./host-csp.ts";
export type HostStatus="loading"|"ready"|"error"|"killed"|"destroyed";
export type HostEvent=
  |{type:"status";status:HostStatus}
  |{type:"ready"|"reveal-request"|"exit"}
  |{type:"phase";phase:ArtifactPhase}
  |{type:"shortcut";code:ShortcutKey}
  |{type:"result";result:ReviewResult}
  |{type:"killed";reason:string}
  |{type:"unprotected";detail:string;enforced:boolean}
  |{type:"error";message:string;phase?:string};
export interface HostOptions{
  container:HTMLElement; artifact:Artifact; title?:string; url:string; cached?:boolean;
  hostCspCheck?:"off"|"enforce"|"warn";killOnNavigation?:boolean;
  timeoutMs?:number;
  onEvent(event:HostEvent):void;
}
export class ArtifactHost{
  readonly iframe=document.createElement("iframe");
  status:HostStatus="loading";
  private opts:HostOptions;
  private channel=new MessageChannel();
  private watchdog?:ReturnType<typeof setInterval>;
  private documentCheck?:ReturnType<typeof setTimeout>;
  private finished=false;
  private interacted=false;
  private readyAt=Infinity;
  get canAutoRate() {
    return this.status==="ready" && !document.hidden && this.interacted &&
      performance.now()-this.readyAt>=400 && this.opts.artifact.phase==="question" &&
      this.opts.artifact.context==="review" && this.opts.artifact.capabilities?.autoRate===true;
  }
  private last=performance.now();
  private budget=240;
  private closed=false;
  constructor(opts:HostOptions){
    this.opts=opts;
    const frame=this.iframe;
    if(opts.cached){
      if(!navigator.serviceWorker?.controller||opts.url!==new URL("offline-visual-frame.html",document.baseURI).href)throw Error("Invalid offline frame");
    }else frame.sandbox.add("allow-scripts");
    frame.referrerPolicy="no-referrer";
    frame.title=opts.title??"Artifact";
    frame.style.cssText="border:0;display:block;width:100%;flex:1 0 auto";
    this.resize(opts.artifact.capabilities?.preferredHeight??520);
    this.setStatus("loading");
    if(opts.hostCspCheck==="off")this.start();
    else void checkHostNavigationProtection().then(r=>{
      if(this.closed)return;
      if(!r.protected){
        const enforced=opts.hostCspCheck==="enforce";
        console.error("[wengu/runtime] UNSAFE HOST PAGE",r.detail,enforced?"not loaded":"");
        opts.onEvent({type:"unprotected",detail:r.detail,enforced});
        if(enforced){this.fail(r.detail);return}
      }
      this.start();
    });
  }
  private resize(n:number){this.iframe.style.height=Math.max(120,Math.min(2000,Number.isFinite(n)?n:520))+"px"}
  private setStatus(status:HostStatus){this.status=status;this.opts.onEvent({type:"status",status})}
  private start(){
    const {iframe,opts,channel}=this;
    let loads=0;
    iframe.onload=()=>{
      if(++loads>1){
        if(opts.killOnNavigation===false)return;
        if(loads>2){this.kill("navigated");return}
        // document.close() can fire a second load on either side of "ready" in
        // Chromium. Only the original document can reply over its private port.
        this.documentCheck=setTimeout(()=>this.kill("navigated"),1200);
        channel.port1.postMessage({type:"confirm-document"});
        return;
      }
      if(opts.cached){
        iframe.sandbox.add("allow-scripts");
        if(iframe.contentDocument){this.kill("protocol-abuse");return}
      }
      channel.port1.onmessage=e=>this.receive(e.data);
      const buffers=Object.values(opts.artifact.assets??{}).filter((a):a is ArrayBuffer=>a instanceof ArrayBuffer);
      iframe.contentWindow?.postMessage({v:2,artifact:opts.artifact},"*",[channel.port2,...new Set(buffers)]);
    };
    iframe.src=opts.url;
    opts.container.append(iframe);
    this.last=performance.now();
    this.watchdog=setInterval(()=>{
      if(document.hidden)this.last=performance.now();
      if(performance.now()-this.last>(opts.timeoutMs??3000)){this.kill("unresponsive");return}
      this.budget=Math.min(this.budget+60,240);
      this.channel.port1.postMessage({type:"ping"});
    },500);
  }
  private receive(m:HostEvent|{type:"user-input"}|{type:"pong"}|{type:"document-active"}|{type:"resize";height:number}){
    if(this.closed)return;
    if(--this.budget<0){this.kill("flood");return}
    if(m.type==="document-active"){clearTimeout(this.documentCheck);return}
    if(m.type==="pong"){this.last=performance.now();return}
    if(m.type==="resize"){this.resize(m.height);return}
    if(m.type==="error"){this.fail(String(m.message));return}
    if(m.type==="user-input"){this.interacted=true;return}
    if(m.type==="ready"){this.readyAt=performance.now();this.setStatus("ready")}
    if(m.type==="exit")this.focus(false);
    if(m.type==="shortcut"&&!SHORTCUT_KEYS.includes(m.code))return;
    if(m.type==="result"){
      if(this.finished)return;
      this.finished=true;
      this.focus(false);
      m.result.autoRate=m.result.autoRate===true && this.canAutoRate;
    }
    this.opts.onEvent(m);
  }
  private fail(message:string){
    this.setStatus("error");
    this.teardown();
    this.opts.onEvent({type:"error",phase:"load",message});
  }
  setPhase(phase:ArtifactPhase){
    this.opts.artifact.phase=phase;
    if(phase==="reveal")this.focus(false);
    this.channel.port1.postMessage({type:"phase",phase});
  }
  setTheme(theme:ArtifactTheme,tokens?:Record<string,string>){
    this.opts.artifact.theme=theme;
    if(tokens)this.opts.artifact.themeTokens=tokens;
    this.channel.port1.postMessage({type:"theme",theme,tokens});
  }
  focus(active:boolean){
    this.channel.port1.postMessage({type:"focus",active});
    if(active)this.iframe.contentWindow?.focus();
    else if(document.activeElement===this.iframe){this.iframe.blur();window.focus()}
  }
  private teardown(){
    this.closed=true;
    clearInterval(this.watchdog);
    clearTimeout(this.documentCheck);
    this.channel.port1.postMessage({type:"destroy"});
    this.channel.port1.close();
    this.iframe.onload=null;
    this.iframe.remove();
  }
  kill(reason="manual"){if(!this.closed){this.teardown();this.setStatus("killed");this.opts.onEvent({type:"killed",reason})}}
  destroy(){if(!this.closed){this.teardown();this.setStatus("destroyed")}}
}
