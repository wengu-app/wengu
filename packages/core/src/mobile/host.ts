// Installed before module initialization. Neither embedded engine has a DOM.
import { encode, decode } from "./bytes.js";
declare function nativeDigest(data: string): string;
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
        const bytes = decode(nativeDigest(encode(data)));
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
