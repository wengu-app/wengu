import {it, expect} from "vitest";
import {checkArtifact} from "@wengu/runtime";

it.each([
  'const top=20; const text="fetch"; const obj={top:10,parent:"location"}; mesh.parent; node.location;',
  'function layout(parent,{top}) {return parent+top}; const url="https://example.org";',
  'const fetch=x=>x; fetch("cookie"); { const window={}; window.location=1 }',
])("allows non-global names in %s",code=>{
  expect(checkArtifact("<script>"+code+"</script>").errors).toEqual([]);
});
it.each(["fetch('/x')","window['fetch']('/')","navigator.sendBeacon('/')","top.location","document.cookie",
  "const obj={top}","function f(parent){return parent} parent.postMessage(1)","import('bad')"])("rejects %s",code=>{
  expect(checkArtifact("<script>"+code+"</script>").ok).toBe(false);
});
