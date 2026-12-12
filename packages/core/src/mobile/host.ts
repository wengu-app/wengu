// Installed before module initialization. Neither embedded engine has a DOM.
declare function nativeRandom(size: number): string;
Object.assign(globalThis, {
  performance: { now: () => Date.now() },
  crypto: {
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
    decode(bytes: Uint8Array) {
      let text = "";
      for (const b of bytes) text += String.fromCharCode(b);
      return decodeURIComponent(escape(text));
    }
  },
});
