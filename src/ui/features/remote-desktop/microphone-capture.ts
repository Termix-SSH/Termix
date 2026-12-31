/** Records this computer's microphone. */
import { PcmConverter, type MicrophoneFormat } from "./microphone-pcm.ts";
// Never as a data: address, the page's own rules refuse those as scripts.
import workletUrl from "./microphone-worklet.js?url&no-inline";

const START_MS = 3000;

export interface MicrophoneCapture {
  setMuted(muted: boolean): void;
  stop(): void;
}

export interface CaptureEvents {
  onPcm: (pcm: Uint8Array) => void;
  /** The microphone was unplugged or taken away. */
  onEnded: () => void;
}

/** Browsers only hand out a microphone over https or on localhost. */
export const canUseMicrophone = (): boolean =>
  window.isSecureContext &&
  typeof navigator.mediaDevices?.getUserMedia === "function" &&
  typeof AudioWorkletNode === "function";

export async function startCapture(
  format: MicrophoneFormat,
  { onPcm, onEnded }: CaptureEvents,
): Promise<MicrophoneCapture> {
  const media = await navigator.mediaDevices.getUserMedia({ audio: true });
  const tracks = media.getAudioTracks();
  let context: AudioContext | null = null;
  const stop = () => {
    for (const track of tracks) {
      track.onended = null;
      track.stop();
    }
    if (context && context.state !== "closed") {
      void context.close().catch(() => {});
    }
  };
  try {
    const { source, sound } = openSource(media, format.rate);
    context = sound;
    await sound.audioWorklet.addModule(workletUrl);
    const node = new AudioWorkletNode(sound, "termix-microphone");
    const converter = new PcmConverter(sound.sampleRate, format);
    node.port.onmessage = ({ data }: MessageEvent<Float32Array[][]>) => {
      onPcm(joinBytes(data.map((part) => converter.convert(part))));
    };
    // It plays nothing, but browsers only run what leads to the speakers.
    source.connect(node).connect(sound.destination);
    for (const track of tracks) track.onended = onEnded;
    await started(sound);
  } catch (error) {
    stop();
    throw error;
  }
  return {
    setMuted: (muted) => {
      for (const track of tracks) track.enabled = !muted;
      if (!muted) void context?.resume().catch(() => {});
    },
    stop,
  };
}

/** Firefox never starts sound on a computer without a sound output. */
async function started(sound: AudioContext): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error("The browser did not start the sound")),
      START_MS,
    );
  });
  await Promise.race([sound.resume(), late]).finally(() => clearTimeout(timer));
}

/** The browser resamples best. Firefox can't, so there our own converter does. */
function openSource(media: MediaStream, rate: number) {
  let sound: AudioContext | null = null;
  try {
    sound = new AudioContext({ sampleRate: rate });
    return { sound, source: sound.createMediaStreamSource(media) };
  } catch {
    void sound?.close().catch(() => {});
    sound = new AudioContext();
    return { sound, source: sound.createMediaStreamSource(media) };
  }
}

function joinBytes(pieces: Uint8Array[]): Uint8Array {
  const whole = new Uint8Array(
    pieces.reduce((sum, piece) => sum + piece.length, 0),
  );
  let at = 0;
  for (const piece of pieces) {
    whole.set(piece, at);
    at += piece.length;
  }
  return whole;
}
