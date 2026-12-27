import {parse, type Node} from "acorn";
import {analyze, type Scope} from "periscopic";
const forbidden = /^(?:eval|Function|fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|RTCPeerConnection|WebTransport|Worker|SharedWorker|localStorage|sessionStorage|indexedDB|cookie|location|parent|top|opener|postMessage|importScripts)$/;

export const versions={three:"0.187.0",d3:"7.9.0",katex:"0.16.22"} as const;
export type LibraryId=keyof typeof versions;
export function checkArtifact(html:string){
  const errors=new Set<string>(),libraries=new Set<LibraryId>();
  if(!html.trim()||new TextEncoder().encode(html).length>524288)errors.add("HTML must be 1–524288 bytes");
  const markup=html.replace(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi,(_,attr,code)=>{
    if(/\bsrc\s*=/i.test(attr))errors.add("Use inline scripts");
    if(/importmap|application\/json/i.test(attr))return "";
    check(code,/module/i.test(attr));
    return "";
  });
  if(/<(iframe|frame|base|object|embed|link|form)\b|<meta\b[^>]*http-equiv|@import\b|(?:\b(?:href|src|action|srcset|poster)\s*=\s*|url\()\s*["']?\s*(?:https?:|\/\/|javascript:|file:|\/)/i.test(markup))errors.add("External resource, navigation or nested frame");
  for(const m of markup.matchAll(/\son\w+\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi))check("function handler(event){"+(m[1]??m[2]??m[3])+"}",false);
  function check(code:string,module:boolean){
    try {
      const ast = parse(code, {ecmaVersion:"latest",sourceType:module?"module":"script"});
      const {map,scope,globals} = analyze(ast as Parameters<typeof analyze>[0]);
      for (const name of globals.keys()) if (forbidden.test(name)) errors.add("Disallowed API "+name);
      function walk(n: unknown, parent: Scope) {
        if (!n || typeof n !== "object") return;
        const current = map.get(n as Parameters<typeof analyze>[0]) ?? parent;
        const node = n as Node & {source?:{value?:unknown}};
        if (node.type === "MemberExpression") {
          const member = node as import("acorn").MemberExpression;
          const object = member.object, key = member.property;
          const name = !member.computed && key.type==="Identifier" ? key.name :
            member.computed && key.type==="Literal" ? String(key.value) : "";
          if (object.type==="Identifier" && /^(window|self|globalThis|document|navigator)$/.test(object.name)
              && !current.has(object.name) && forbidden.test(name)) errors.add("Disallowed API "+name);
        }
      if(node.type?.startsWith("Import")&&node.source||node.type?.startsWith("Export")&&node.source){
        const spec=String(node.source.value),id=spec.split(/[@/]/)[0] as LibraryId;
        const bare=spec.replace(id+"@"+versions[id],id);
        if(!Object.hasOwn(versions,id)||!(bare===id||/^three\/addons\/(controls\/OrbitControls|loaders\/GLTFLoader)\.js$/.test(bare)))errors.add("Unsupported import "+spec);
        else libraries.add(id);
      }
        for (const child of Object.values(n)) walk(child, current);
      }
      walk(ast,scope);
    } catch(e) {errors.add(String(e))}
  }
  return {ok:!errors.size,errors:[...errors],libraries:[...libraries]};
}
