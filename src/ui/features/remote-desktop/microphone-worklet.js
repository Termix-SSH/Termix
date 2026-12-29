// Runs on the browser's sound thread. It only passes the samples on, the rest
// is in microphone-capture.ts.
const FRAMES = 1024;

class MicrophoneProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.parts = [];
    this.frames = 0;
  }

  process([input]) {
    if (!input.length) return true;
    this.parts.push(input.map((channel) => channel.slice()));
    this.frames += input[0].length;
    if (this.frames >= FRAMES) {
      this.port.postMessage(this.parts);
      this.parts = [];
      this.frames = 0;
    }
    return true;
  }
}

registerProcessor("termix-microphone", MicrophoneProcessor);
