/** Turns what the browser records into the sound the remote side asked for. */

export interface MicrophoneFormat {
  rate: number;
  channels: number;
}

/**
 * 16 bit little endian samples at another rate. It keeps its place between
 * calls, so the pieces fit together without a click.
 */
export class PcmConverter {
  private readonly step: number;
  /** Where the next sample is, counted from the start of the next input. */
  private position = 0;
  private last: number[];

  constructor(
    fromRate: number,
    private readonly to: MicrophoneFormat,
  ) {
    this.step = fromRate / to.rate;
    this.last = Array.from({ length: to.channels }, () => 0);
  }

  /** `input` has one list of samples for each channel, from -1 to 1. */
  convert(input: Float32Array[]): Uint8Array {
    const { step, to } = this;
    const frames = input[0]?.length ?? 0;
    if (frames === 0) return new Uint8Array();
    const channels = this.last.map((_, index) => channelOf(input, to, index));
    const count = Math.max(0, Math.ceil((frames - 1 - this.position) / step));
    const out = new DataView(new ArrayBuffer(count * to.channels * 2));
    for (let frame = 0; frame < count; frame++) {
      const at = this.position + frame * step;
      const before = Math.floor(at);
      channels.forEach((sample, channel) => {
        const from = before < 0 ? this.last[channel] : sample(before);
        const value = from + (sample(before + 1) - from) * (at - before);
        out.setInt16((frame * to.channels + channel) * 2, toInt16(value), true);
      });
    }
    // Never further back than the one sample kept, whatever rounding does.
    this.position = Math.max(-1, this.position + count * step - frames);
    this.last = channels.map((sample) => sample(frames - 1));
    return new Uint8Array(out.buffer);
  }
}

/** Reads one channel of the output: a mix for mono, or the input's own. */
function channelOf(
  input: Float32Array[],
  to: MicrophoneFormat,
  index: number,
): (frame: number) => number {
  if (to.channels === 1 && input.length > 1) {
    return (frame) =>
      input.reduce((sum, channel) => sum + channel[frame], 0) / input.length;
  }
  const channel = input[Math.min(index, input.length - 1)];
  return (frame) => channel[frame];
}

function toInt16(value: number): number {
  const kept = Math.max(-1, Math.min(1, value));
  return Math.round(kept * 0x7fff);
}
