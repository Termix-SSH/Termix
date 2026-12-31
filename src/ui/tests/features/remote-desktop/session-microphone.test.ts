import type Guacamole from "guacamole-common-js";
import { describe, expect, it, vi } from "vitest";
import type {
  CaptureEvents,
  MicrophoneCapture,
} from "@/features/remote-desktop/microphone-capture";
import { createSessionMicrophone } from "@/features/remote-desktop/session-microphone";

const WANTS = ["44100", "2"];
const flush = () => new Promise((done) => setTimeout(done));

function fakeClient() {
  const streams: {
    onack?: (status: { code: number }) => void;
    sendBlob: ReturnType<typeof vi.fn>;
    sendEnd: ReturnType<typeof vi.fn>;
  }[] = [];
  const createAudioStream = vi.fn(() => {
    const stream = { sendBlob: vi.fn(), sendEnd: vi.fn() };
    streams.push(stream);
    return stream;
  });
  const client = { createAudioStream } as unknown as Guacamole.Client;
  return { client, createAudioStream, streams };
}

function setup(options?: { shared?: boolean }) {
  const devices: (MicrophoneCapture & CaptureEvents)[] = [];
  const capture = vi.fn(async (_format: unknown, events: CaptureEvents) => {
    const device = { ...events, setMuted: vi.fn(), stop: vi.fn() };
    devices.push(device);
    return device;
  });
  const microphone = createSessionMicrophone(capture, options);
  const made = fakeClient();
  microphone.attach(made.client);
  return { ...made, capture, devices, microphone };
}

async function live() {
  const made = setup();
  made.microphone.wanted(WANTS);
  await flush();
  expect(made.microphone.getState()).toBe("live");
  return made;
}

describe("the microphone of an RDP session", () => {
  it("asks only once the remote side listens", async () => {
    const { microphone, capture, createAudioStream, devices, streams } =
      setup();
    expect(capture).not.toHaveBeenCalled();
    expect(microphone.getState()).toBe("idle");
    microphone.wanted(WANTS);
    expect(microphone.getState()).toBe("asking");
    await flush();
    expect(microphone.getState()).toBe("live");
    expect(createAudioStream).toHaveBeenCalledExactlyOnceWith(
      "audio/L16;rate=44100,channels=2",
    );
    devices[0].onPcm(new Uint8Array([1, 2, 3]));
    expect(streams[0].sendBlob).toHaveBeenCalledWith(btoa("\x01\x02\x03"));
  });

  it("waits for a click on a host someone else shared", async () => {
    const { microphone, capture } = setup({ shared: true });
    microphone.wanted(WANTS);
    await flush();
    expect(capture).not.toHaveBeenCalled();
    expect(microphone.getState()).toBe("off");
    microphone.press();
    await flush();
    expect(microphone.getState()).toBe("live");
  });

  it("sends silence while muted", async () => {
    const { microphone, devices, streams } = await live();
    microphone.press();
    expect(microphone.getState()).toBe("muted");
    expect(devices[0].setMuted).toHaveBeenLastCalledWith(true);
    devices[0].onPcm(new Uint8Array([1, 2]));
    expect(streams[0].sendBlob).toHaveBeenLastCalledWith(btoa("\0\0"));
    microphone.press();
    expect(microphone.getState()).toBe("live");
    expect(devices[0].setMuted).toHaveBeenLastCalledWith(false);
  });

  it("stays muted when a program listens again or the session comes back", async () => {
    const { microphone, devices } = await live();
    microphone.press();
    microphone.wanted(["0", "0", ""]);
    expect(microphone.getState()).toBe("idle");
    expect(devices[0].stop).toHaveBeenCalled();
    microphone.wanted(WANTS);
    await flush();
    expect(microphone.getState()).toBe("muted");
    microphone.attach(fakeClient().client);
    expect(devices[1].stop).toHaveBeenCalled();
    microphone.wanted(WANTS);
    await flush();
    expect(microphone.getState()).toBe("muted");
    expect(devices[2].setMuted).toHaveBeenLastCalledWith(true);
  });

  it("turns off when the session is shared, and stays off after", async () => {
    const { microphone, devices, capture } = await live();
    microphone.wanted(["0", "0", "shared"]);
    expect(microphone.getState()).toBe("shared");
    expect(devices[0].stop).toHaveBeenCalled();
    microphone.press();
    expect(capture).toHaveBeenCalledOnce();
    microphone.wanted(WANTS);
    await flush();
    expect(microphone.getState()).toBe("off");
    expect(capture).toHaveBeenCalledOnce();
    microphone.press();
    await flush();
    expect(microphone.getState()).toBe("live");
  });

  it("turns off when the app locks", async () => {
    const { microphone, devices, streams } = await live();
    microphone.hold();
    expect(devices[0].stop).toHaveBeenCalled();
    expect(streams[0].sendEnd).toHaveBeenCalled();
    expect(microphone.getState()).toBe("off");
    // A program that listens again does not turn it back on either.
    microphone.wanted(["0", "0", ""]);
    microphone.wanted(WANTS);
    await flush();
    expect(microphone.getState()).toBe("off");
  });

  it("does not start behind a lock that came before the program", async () => {
    const { microphone, capture } = setup();
    microphone.hold();
    microphone.wanted(WANTS);
    await flush();
    expect(capture).not.toHaveBeenCalled();
    expect(microphone.getState()).toBe("off");
  });

  it("is gone in view only, and off after", async () => {
    const { microphone, devices, capture } = await live();
    microphone.setViewOnly(true);
    expect(devices[0].stop).toHaveBeenCalled();
    expect(microphone.getState()).toBe("idle");
    microphone.press();
    microphone.wanted(WANTS);
    await flush();
    expect(capture).toHaveBeenCalledOnce();
    microphone.setViewOnly(false);
    expect(microphone.getState()).toBe("off");
  });

  it("stops with the session, also when the yes comes later", async () => {
    const { microphone, client, devices, createAudioStream } = setup();
    microphone.wanted(WANTS);
    microphone.detach(client);
    await flush();
    expect(devices[0].stop).toHaveBeenCalled();
    expect(createAudioStream).not.toHaveBeenCalled();
    expect(microphone.getState()).toBe("idle");
  });

  it.each([
    ["NotAllowedError", "blocked"],
    ["NotFoundError", "missing"],
    ["NotReadableError", "failed"],
  ])(
    "says what is wrong after %s and tries again on a click",
    async (name, state) => {
      const { microphone, capture } = setup();
      capture.mockRejectedValueOnce(new DOMException("no", name));
      microphone.wanted(WANTS);
      await flush();
      expect(microphone.getState()).toBe(state);
      // Never asks again by itself.
      microphone.wanted(["0", "0", ""]);
      microphone.wanted(WANTS);
      await flush();
      expect(capture).toHaveBeenCalledOnce();
      microphone.press();
      await flush();
      expect(microphone.getState()).toBe("live");
    },
  );

  it("says so when the microphone is unplugged", async () => {
    const { microphone, devices } = await live();
    devices[0].onEnded();
    expect(microphone.getState()).toBe("missing");
    expect(devices[0].stop).toHaveBeenCalled();
  });

  it("stops when the engine closes the stream", async () => {
    const { microphone, devices, streams } = await live();
    streams[0].onack?.({ code: 0x205 });
    expect(devices[0].stop).toHaveBeenCalled();
    expect(streams[0].sendEnd).not.toHaveBeenCalled();
    expect(microphone.getState()).toBe("off");
  });

  it("leaves sound out when the line can't keep up", async () => {
    const { devices, streams } = await live();
    for (let i = 0; i < 100; i++) devices[0].onPcm(new Uint8Array([1]));
    const sent = streams[0].sendBlob.mock.calls.length;
    expect(sent).toBeLessThan(100);
    streams[0].onack?.({ code: 0 });
    devices[0].onPcm(new Uint8Array([1]));
    expect(streams[0].sendBlob).toHaveBeenCalledTimes(sent + 1);
  });
});
