import type { SqlDatabase } from "../db/driver.js";
import type { MediaStore } from "../media/store.js";

const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
export function encode(data: Uint8Array): string {
  const chunks: string[] = [];
  let part = "";
  for (let i = 0; i < data.length; i += 3) {
    const v = (data[i]! << 16) | ((data[i+1] ?? 0) << 8) | (data[i+2] ?? 0);
    part += alphabet[v >>> 18]! + alphabet[(v >>> 12) & 63]! +
      (i+1 < data.length ? alphabet[(v >>> 6) & 63] : "=") +
      (i+2 < data.length ? alphabet[v & 63] : "=");
    if (part.length >= 8192) { chunks.push(part); part = ""; }
  }
  return chunks.join("") + part;
}

const codes = new Int16Array(256).fill(-1);
for (let i = 0; i < 64; i++) codes[alphabet.charCodeAt(i)] = i;
export function decode(text: string): Uint8Array {
  const size = text.length;
  if (size % 4) throw Error("文件编码无效");
  const padding = text.endsWith("==") ? 2 : text.endsWith("=") ? 1 : 0;
  const bytes = new Uint8Array(size / 4 * 3 - padding);
  let pos = 0, bits = 0, value = 0;
  for (let i = 0; i < size - padding; i++) {
    const code = codes[text.charCodeAt(i)] ?? -1;
    if (code < 0) throw Error("文件编码无效");
    value = (value << 6) | code;
    bits += 6;
    if (bits >= 8) { bits -= 8; bytes[pos++] = value >>> bits; }
  }
  return bytes;
}

// The bridge only accepts SHA-256 addresses and an engine-private staging
// file. Base64 chunks are bounded even during migration of old SQL rows.
declare function nativeBlob(request:string):string;
export const chunkSize = 48 * 1024;
export function fileCall(op:string,key:string,offset=0,data=""):string {
  const result=JSON.parse(nativeBlob(JSON.stringify([op,key,offset,data])));
  if (result.error) throw Error(result.error);
  return result.value;
}
export function readFile(key:string) {
  const size=Number(fileCall("size",key));
  if (size < 0) throw Error("找不到本机附件");
  const bytes=new Uint8Array(size);
  for(let i=0;i<size;i+=chunkSize) {
    const part=decode(fileCall("read",key,i));
    if(part.length!==Math.min(chunkSize,size-i)) throw Error("附件读取不完整");
    bytes.set(part,i);
  }
  return bytes;
}
export function writeFile(key:string,bytes:Uint8Array) {
  fileCall("start",key);
  for(let i=0;i<bytes.length;i+=chunkSize)
    fileCall("append",key,i,encode(bytes.subarray(i,i+chunkSize)));
  fileCall("finish",key,bytes.length);
}

export class DeviceMedia implements MediaStore {
  readonly kind = "device";
  constructor(db:SqlDatabase) {
    if(!db.value("SELECT 1 FROM sqlite_master WHERE type='table' AND name='device_blobs'"))return;
    for(const {hash,n} of db.all<{hash:string;n:number}>("SELECT hash,length(content) n FROM device_blobs")){
      fileCall("start",hash);
      let offset=0;
      for(let i=0;i<n;i+=65536){
        const data=String(db.value("SELECT substr(content,?,65536) FROM device_blobs WHERE hash=?",[i+1,hash]));
        fileCall("append",hash,offset,data);
        offset+=decode(data).length;
      }
      // Only remove the old row after atomic installation and digest verification.
      fileCall("finish",hash,offset);
      db.run("DELETE FROM device_blobs WHERE hash=?",[hash]);
    }
    db.exec("DROP TABLE device_blobs");
  }
  size(hash:string) { return Number(fileCall("size",hash)); }
  async has(hash:string) {return this.size(hash)>=0}
  async put(hash:string,data:Uint8Array) {writeFile(hash,data)}
  async bytes(hash:string) {return this.size(hash)<0?null:readFile(hash)}
  async get(hash:string,type?:string) {
    const data=await this.bytes(hash);
    return data ? new Blob([data as Uint8Array<ArrayBuffer>],{type}) : null;
  }
  async delete(hash:string) {fileCall("delete",hash)}
}
