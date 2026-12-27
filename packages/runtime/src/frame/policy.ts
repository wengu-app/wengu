export const FRAME_CSP = [
  "default-src 'none'", "script-src 'unsafe-inline' blob:", "style-src 'unsafe-inline' blob: data:",
  "img-src data: blob:", "font-src data: blob:", "media-src data: blob:", "connect-src data: blob:",
  "worker-src 'none'", "frame-src 'none'", "form-action 'none'", "base-uri 'none'", "object-src 'none'",
].join("; ");
