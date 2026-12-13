import processorUrl from "./pcm-worklet.js?url&no-inline";

// Keep recordings playable after sync, including on devices with different native codecs.
export function wav(samples: Int16Array<ArrayBuffer>[], rate: number): Blob {
  const length = samples.reduce((n, chunk) => n + chunk.byteLength, 0);
  const header = new DataView(new ArrayBuffer(44));
  const text = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) header.setUint8(offset + i, value.charCodeAt(i));
  };
  text(0, "RIFF");
  header.setUint32(4, length + 36, true);
  text(8, "WAVEfmt ");
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true);
  header.setUint16(22, 1, true);
  header.setUint32(24, rate, true);
  header.setUint32(28, rate * 2, true);
  header.setUint16(32, 2, true);
  header.setUint16(34, 16, true);
  text(36, "data");
  header.setUint32(40, length, true);
  return new Blob([header, ...samples], { type: "audio/wav" });
}

export interface Capture {
  stop(): void;
  cancel(): void;
}

export function captureVoice(
  limit: number,
  update: (seconds: number, peak: number) => void,
  finish: (file: File) => void,
  fail: (reason: unknown) => void,
): Capture {
  let stream: MediaStream | undefined;
  let context: AudioContext | undefined;
  let node: AudioWorkletNode | undefined;
  let closed = false, stopping = false, count = 0;
  let timeout: number | undefined;
  const chunks: Int16Array<ArrayBuffer>[] = [];
  const stopTracks = () => stream?.getTracks().forEach(track => track.stop());
  const cancel = () => {
    closed = true;
    clearTimeout(timeout);
    stopTracks();
    node?.port.close();
    node?.disconnect();
    if (context) void context.close().catch(() => {});
    context = undefined;
    document.removeEventListener("visibilitychange", visibility);
    window.removeEventListener("pagehide", cancel);
  };
  const error = (reason: unknown) => {
    if (closed) return;
    cancel();
    fail(reason);
  };
  const done = () => {
    if (closed) return;
    if (!count || !context) return error(new Error("empty"));
    const rate = context.sampleRate;
    cancel();
    finish(new File([wav(chunks, rate)], "voice-" + Date.now() + ".wav", { type: "audio/wav" }));
  };
  const stop = () => {
    if (closed || stopping) return;
    if (!node) return error(new Error("interrupted"));
    stopping = true;
    stopTracks();
    node.port.postMessage("stop");
    // Safari may suspend the audio thread as soon as the app goes into the background.
    timeout = window.setTimeout(done, 300);
  };
  function visibility() {
    if (document.hidden) stop();
  }
  async function begin() {
    context = new AudioContext();
    const resumed = context.resume();
    const microphone = async () => {
      if (window.wenguDesktop) await window.wenguDesktop.requestVoiceCapture();
      if (closed) return;
      const input = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 }, video: false });
      stream = input;
      if (closed) stopTracks();
      else for (const track of input.getTracks()) track.onended = stop;
    };
    await Promise.all([resumed, microphone(), context.audioWorklet.addModule(processorUrl)]);
    if (closed || !stream) return;
    node = new AudioWorkletNode(context, "wengu-voice", { channelCount: 1, channelCountMode: "explicit" });
    node.onprocessorerror = error;
    node.port.onmessage = ({ data }: MessageEvent<Int16Array<ArrayBuffer> | null>) => {
      if (closed || !context) return;
      if (!data || 44 + (count + data.length) * 2 > limit) return done();
      chunks.push(data);
      count += data.length;
      let peak = 0;
      for (const sample of data) peak = Math.max(peak, Math.abs(sample));
      update(count / context.sampleRate, peak / 32768);
    };
    context.createMediaStreamSource(stream).connect(node).connect(context.destination);
    update(0, 0);
  }
  document.addEventListener("visibilitychange", visibility);
  window.addEventListener("pagehide", cancel);
  void begin().catch(error);
  return { stop, cancel };
}
