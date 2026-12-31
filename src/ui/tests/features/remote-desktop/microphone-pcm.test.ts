import { describe, expect, it } from "vitest";
import {
  PcmConverter,
  type MicrophoneFormat,
} from "@/features/remote-desktop/microphone-pcm";

const samples = (bytes: Uint8Array) =>
  [...new Int16Array(bytes.slice().buffer)].map((value) => value / 0x7fff);

/** Runs it over pieces as small as the browser hands them out. */
function run(input: Float32Array[], from: number, to: MicrophoneFormat) {
  const converter = new PcmConverter(from, to);
  const out: number[] = [];
  for (let at = 0; at < input[0].length; at += 128) {
    const piece = input.map((channel) => channel.slice(at, at + 128));
    out.push(...samples(converter.convert(piece)));
  }
  return out;
}

const tone = (rate: number, seconds = 0.5) =>
  Float32Array.from(
    { length: rate * seconds },
    (_, i) => 0.5 * Math.sin((2 * Math.PI * 440 * i) / rate),
  );

describe("PcmConverter", () => {
  it.each([
    [48000, 44100],
    [44100, 44100],
    [48000, 8000],
    [16000, 48000],
    [44100, 22050],
  ])("keeps a tone whole from %i to %i", (from, to) => {
    const out = run([tone(from)], from, { rate: to, channels: 1 });
    expect(Math.abs(out.length - to / 2)).toBeLessThanOrEqual(to / from + 1);
    const wanted = tone(to);
    const worst = Math.max(
      ...out.slice(1).map((value, i) => Math.abs(value - wanted[i + 1])),
    );
    expect(worst).toBeLessThan(0.01);
  });

  it("mixes two channels into one, and doubles one into two", () => {
    const left = new Float32Array(256).fill(0.5);
    const right = new Float32Array(256).fill(-0.1);
    const mono = run([left, right], 8000, { rate: 8000, channels: 1 });
    expect(mono[10]).toBeCloseTo(0.2, 3);
    const stereo = run([left], 8000, { rate: 8000, channels: 2 });
    expect(stereo[20]).toBeCloseTo(0.5, 3);
    expect(stereo[21]).toBeCloseTo(0.5, 3);
    const both = run([left, right], 8000, { rate: 8000, channels: 2 });
    expect(both[21]).toBeCloseTo(-0.1, 3);
  });

  it("cuts off what is too loud instead of wrapping around", () => {
    const loud = Float32Array.from([3, 3, -3, -3]);
    const out = run([loud], 8000, { rate: 8000, channels: 1 });
    expect(out).toEqual([1, 1, -1]);
  });

  it("makes nothing out of nothing", () => {
    const converter = new PcmConverter(48000, { rate: 44100, channels: 2 });
    expect(converter.convert([])).toHaveLength(0);
    expect(converter.convert([new Float32Array(0)])).toHaveLength(0);
  });
});
