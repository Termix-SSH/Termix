import { afterEach, describe, expect, it, vi } from "vitest";

// In a frame, core requests go through the shell, whose frame policy refuses
// the linked session route.
const refused = vi.hoisted(() =>
  vi.fn(async () => {
    throw new Error("Not allowed from a plugin view");
  }),
);
vi.mock("@/main-axios", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/main-axios")>()),
  authApi: { get: refused },
  getRemoteCoreApi: () => ({ get: refused }),
}));

import { isElectron } from "@/lib/electron";
import { setFrameLinkedServerUrl } from "@/lib/linked-server";
import { setFrameRemoteHostId } from "@/lib/remote-server-api";
import {
  connectFrameLinkedServer,
  markFrameDesktop,
} from "@/plugin-frame/frame-desktop";
import {
  buildOriginWsUrl,
  linkedServerUrl,
  resolveRemoteHostId,
} from "@/plugin-host/sdk-ui";

type TestWindow = Window & { IS_ELECTRON?: boolean; electronAPI?: unknown };

describe("markFrameDesktop", () => {
  afterEach(() => {
    delete (window as TestWindow).IS_ELECTRON;
  });

  it("makes isElectron() true in a frame of the desktop app", () => {
    expect((window as TestWindow).electronAPI).toBeUndefined();
    expect(isElectron()).toBe(false);
    markFrameDesktop(true);
    expect(isElectron()).toBe(true);
  });

  it("follows the shell when it says it is not the desktop app", () => {
    markFrameDesktop(true);
    markFrameDesktop(false);
    expect(isElectron()).toBe(false);
  });

  it("ignores a state update that does not mention the desktop", () => {
    markFrameDesktop(true);
    markFrameDesktop(undefined);
    expect(isElectron()).toBe(true);
  });
});

describe("the SDK's linked server helpers in a desktop frame", () => {
  // What the shell answers for a desktop linked to https://linked.example/base
  // that knows the synced host "sync-1" as host 42 there.
  const shell = vi.fn(async (method: string, args: unknown[]) => {
    if (method === "desktop.remoteServerUrl") return linkedUrl;
    if (method === "desktop.remoteHostId")
      return args[0] === "sync-1" ? 42 : null;
    return null;
  });
  let linkedUrl: string | null = "https://linked.example/base";
  const display = (includeJwt: boolean) =>
    buildOriginWsUrl({
      origin: "remote",
      localPort: 30001,
      localPath: "/plugin-ws/remote-desktop/display",
      remotePath: "/plugin-ws/remote-desktop/display",
      includeJwt,
    });

  afterEach(() => {
    setFrameLinkedServerUrl(null);
    setFrameRemoteHostId(null);
    delete (window as TestWindow).IS_ELECTRON;
    linkedUrl = "https://linked.example/base";
    shell.mockClear();
  });

  it("reach the linked server through the shell", async () => {
    markFrameDesktop(true);
    connectFrameLinkedServer(shell);

    // The connect preflight, the host's id there and the display socket.
    await expect(linkedServerUrl()).resolves.toBe(
      "https://linked.example/base",
    );
    await expect(resolveRemoteHostId("sync-1")).resolves.toBe(42);
    await expect(display(false)).resolves.toEqual({
      url: "wss://linked.example/base/plugin-ws/remote-desktop/display",
      protocols: [],
    });
    expect(shell).toHaveBeenCalledWith("desktop.remoteHostId", ["sync-1"]);
    expect(refused).not.toHaveBeenCalled();
  });

  it("never hand a frame the desktop's session on the linked server", async () => {
    markFrameDesktop(true);
    connectFrameLinkedServer(shell);
    await expect(display(true)).resolves.toBeNull();
  });

  it("say not linked when the shell has no link", async () => {
    markFrameDesktop(true);
    connectFrameLinkedServer(shell);
    linkedUrl = null;
    await expect(linkedServerUrl()).resolves.toBeNull();
    await expect(display(false)).resolves.toBeNull();
    await expect(resolveRemoteHostId("unknown")).resolves.toBeNull();
  });
});
