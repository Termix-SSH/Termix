import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock("@/app-api", () => ({ usePluginApi: () => api }));

import {
  ENTER_KEYSYM,
  recordingFromToken,
  signOutOfWindows,
  typeAsKeys,
  typeText,
  useSessionRecording,
} from "@/features/remote-desktop/session-actions";

describe("sign out of Windows", () => {
  it("opens Run, types logoff and presses Enter", async () => {
    const keys: Array<[number, boolean]> = [];
    const send = (key: number, pressed: boolean) => keys.push([key, pressed]);
    await signOutOfWindows(send, 0xffeb, async () => undefined);
    expect(keys.slice(0, 4)).toEqual([
      [0xffeb, true],
      [0x72, true],
      [0x72, false],
      [0xffeb, false],
    ]);
    const typed = keys
      .slice(4, -2)
      .filter(([, pressed]) => pressed)
      .map(([key]) => String.fromCharCode(key))
      .join("");
    expect(typed).toBe("logoff");
    expect(keys.slice(-2)).toEqual([
      [ENTER_KEYSYM, true],
      [ENTER_KEYSYM, false],
    ]);
  });

  it("releases each key it types", () => {
    const keys: Array<[number, boolean]> = [];
    typeText((key, pressed) => keys.push([key, pressed]), "ab");
    expect(keys).toEqual([
      [0x61, true],
      [0x61, false],
      [0x62, true],
      [0x62, false],
    ]);
  });
});

describe("typing the clipboard as keys", () => {
  async function typed(text: string, shift: boolean, going = () => true) {
    const keys: string[] = [];
    await typeAsKeys(
      (key, pressed) => keys.push(`${key.toString(16)}${pressed ? "+" : "-"}`),
      text,
      { shift, going },
    );
    return keys.join(" ");
  }

  it("presses each character, line breaks inside and not the last one", async () => {
    expect(await typed("aB\r\nc\n", false)).toBe(
      "61+ 61- 42+ 42- ff0d+ ff0d- 63+ 63-",
    );
  });

  it("holds Shift for consoles that go by the key", async () => {
    expect(await typed("a@é", true)).toBe(
      "61+ 61- ffe1+ 40+ 40- ffe1- e9+ e9-",
    );
  });

  it("stops when the session is gone", async () => {
    let left = 1;
    expect(await typed("abc", false, () => left-- > 0)).toBe("61+ 61-");
  });
});

describe("recording from the toolbar", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.get.mockResolvedValue({
      data: { available: true, recording: false, forced: false },
    });
  });

  it("starts and stops it, by what the session itself says", async () => {
    api.post.mockResolvedValue({ data: { recording: true } });
    const { result, rerender } = renderHook(
      ({ live }) => useSessionRecording("a b", live),
      {
        initialProps: {
          live: null as Parameters<typeof useSessionRecording>[1],
        },
      },
    );
    await waitFor(() => expect(result.current.available).toBe(true));
    expect(api.get).toHaveBeenCalledWith("sessions/a%20b/recording");
    await act(async () => void (await result.current.toggle()));
    expect(api.post).toHaveBeenLastCalledWith("sessions/a%20b/recording", {
      on: true,
    });
    expect(result.current.recording).toBe(true);
    rerender({
      live: { active: false, required: false, cutShort: "diskFull" },
    });
    expect(result.current.recording).toBe(false);
    rerender({ live: { active: true, required: true } });
    expect(result.current).toMatchObject({ recording: true, forced: true });
    await act(async () => void (await result.current.toggle()));
    expect(api.post).toHaveBeenLastCalledWith("sessions/a%20b/recording", {
      on: false,
    });
  });

  it("is not there without a session or when the server says no", async () => {
    const none = renderHook(() => useSessionRecording(null));
    expect(none.result.current.available).toBe(false);
    expect(await none.result.current.toggle()).toBe(false);
    api.get.mockRejectedValue(new Error("no"));
    api.post.mockRejectedValue(new Error("no"));
    const { result } = renderHook(() => useSessionRecording("s"));
    await waitFor(() => expect(api.get).toHaveBeenCalled());
    let worked = true;
    await act(async () => {
      worked = await result.current.toggle();
    });
    expect(worked).toBe(false);
    expect(result.current).toMatchObject({ available: false, busy: false });
  });

  it("only takes a recording from a token that has one", () => {
    expect(recordingFromToken({ recorded: true })).toEqual({
      active: true,
      required: false,
    });
    expect(recordingFromToken({})).toBeNull();
  });
});
