// Run only on the audio thread. Send small mono PCM blocks and never echo the mic.
class VoiceCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.block = new Int16Array(2048);
    this.used = 0;
    this.stopped = false;
    this.port.onmessage = () => {
      this.stopped = true;
      if (this.used) this.port.postMessage(this.block.slice(0, this.used));
      this.port.postMessage(null);
    };
  }
  process(inputs) {
    if (this.stopped) return false;
    const input = inputs[0]?.[0];
    if (!input) return true;
    for (const sample of input) {
      this.block[this.used++] = Math.round(Math.max(-1, Math.min(1, sample)) * 32767);
      if (this.used === this.block.length) {
        this.port.postMessage(this.block);
        this.used = 0;
      }
    }
    return true;
  }
}
registerProcessor("wengu-voice", VoiceCapture);
