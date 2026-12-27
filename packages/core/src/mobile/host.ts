// Installed before module initialization. Neither embedded engine has a DOM.
import { encode, decode, chunkSize, fileCall } from "./bytes.js";

declare function nativeRandom(size: number): string;
Object.assign(globalThis, {
  performance: { now: () => Date.now() },
  crypto: {
    randomUUID() {
      const bytes = this.getRandomValues(new Uint8Array(16));
      bytes[6] = (bytes[6]! & 15) | 64;
      bytes[8] = (bytes[8]! & 63) | 128;
      return Array.from(bytes, (b, i) => ([4, 6, 8, 10].includes(i) ? "-" : "") + b.toString(16).padStart(2, "0")).join("");
    },
    subtle: {
      async digest(algorithm: string, data: Uint8Array) {
        if (algorithm !== "SHA-256") throw Error("Unsupported digest");
        fileCall("digestStart","");
        for (let i=0;i<data.length;i+=chunkSize)
          fileCall("digestUpdate","",i,encode(data.subarray(i,i+chunkSize)));
        const bytes = decode(fileCall("digestFinish",""));
        if (bytes.length !== 32) throw Error("附件校验失败");
        return bytes.buffer;
      },
    },
    getRandomValues(bytes: Uint8Array) {
      bytes.set(JSON.parse(nativeRandom(bytes.length)));
      return bytes;
    },
  },
  TextEncoder: class {
    encode(value = "") {
      const bytes = unescape(encodeURIComponent(value));
      return Uint8Array.from(bytes, ch => ch.charCodeAt(0));
    }
  },
  TextDecoder: class {
    decode(bytes: Uint8Array = new Uint8Array()) {
      let text = "";
      for (const b of bytes) text += String.fromCharCode(b);
      return decodeURIComponent(escape(text));
    }
  },
});

// The package codec uses Blob slices. Keep nested parts as views and only
// materialize the requested range on engines without the Web File API.
class MobileBlob {
  readonly parts: Uint8Array[];
  readonly size: number;
  readonly type: string;
  constructor(parts:(MobileBlob|Uint8Array|ArrayBuffer|string)[]=[],options?:{type?:string}) {
    this.parts=parts.flatMap(p=>p instanceof MobileBlob?p.parts:
      [typeof p==="string"?new TextEncoder().encode(p):new Uint8Array(p)]);
    this.size=this.parts.reduce((n,p)=>n+p.length,0);
    this.type=options?.type??"";
  }
  slice(start=0,end=this.size) {
    const parts:Uint8Array[]=[];
    let offset=0;
    for(const p of this.parts){
      if(offset>=end)break;
      if(offset+p.length>start)parts.push(p.subarray(Math.max(0,start-offset),end-offset));
      offset+=p.length;
    }
    return new MobileBlob(parts);
  }
  async arrayBuffer(){
    const bytes=new Uint8Array(this.size);
    let offset=0;
    for(const p of this.parts){bytes.set(p,offset);offset+=p.length}
    return bytes.buffer;
  }
  async text(){return new TextDecoder().decode(new Uint8Array(await this.arrayBuffer()))}
}
if(typeof Blob==="undefined")Object.assign(globalThis,{Blob:MobileBlob});
