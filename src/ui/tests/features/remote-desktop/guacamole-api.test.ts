import { afterEach, describe, expect, it, vi, beforeEach } from "vitest";

const authApiMock = vi.hoisted(() => ({
  get: vi.fn(async () => ({ data: { enabled: false } })),
  post: vi.fn(async () => ({ data: { token: "local-token" } })),
}));
const remoteApiMock = vi.hoisted(() => ({
  get: vi.fn(async () => ({ data: { enabled: true } })),
  post: vi.fn(async () => ({ data: { token: "remote-token" } })),
}));
const isElectronMock = vi.hoisted(() => vi.fn(() => false));
const resolveRemoteHostIdMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/electron", () => ({
  isElectron: isElectronMock,
}));
vi.mock("@/api/remote-server-api", () => ({
  resolveRemoteHostId: resolveRemoteHostIdMock,
}));

import {
  setRemoteDesktopApp,
  getRemoteDesktopStatus,
  hostLimits,
  getGuacamoleConnectionId,
  getGuacamoleToken,
  getGuacamoleTokenFromHost,
  openNativeRdp,
} from "@/features/remote-desktop/guacamole-api";

// Mirrors app.apiFor: the remote server only for a remote origin in the
// desktop app, the ordinary client otherwise.
setRemoteDesktopApp({
  apiFor: (origin) =>
    (origin === "remote" && isElectronMock()
      ? remoteApiMock
      : authApiMock) as never,
});

beforeEach(() => {
  authApiMock.get.mockClear();
  authApiMock.post.mockClear();
  remoteApiMock.get.mockClear();
  remoteApiMock.post.mockClear();
  resolveRemoteHostIdMock.mockReset();
});

describe("guacamole API origin", () => {
  it("uses the shared instance in the browser", async () => {
    isElectronMock.mockReturnValue(false);

    await getRemoteDesktopStatus("remote");
    await getGuacamoleTokenFromHost(9, "remote", { protocol: "vnc" });

    expect(authApiMock.get).toHaveBeenCalledWith("/status");
    expect(authApiMock.post).toHaveBeenCalledOnce();
    expect(remoteApiMock.get).not.toHaveBeenCalled();
    expect(remoteApiMock.post).not.toHaveBeenCalled();
  });

  it("uses the connected remote server in the desktop app", async () => {
    isElectronMock.mockReturnValue(true);

    // Remote Desktop can be off in the embedded backend and on in the server.
    const status = await getRemoteDesktopStatus("remote");
    resolveRemoteHostIdMock.mockResolvedValue(41);
    const token = await getGuacamoleTokenFromHost(9, "remote", {
      protocol: "vnc",
      syncId: "sync-9",
    });

    expect(status.enabled).toBe(true);
    expect(token.token).toBe("remote-token");
    expect(remoteApiMock.get).toHaveBeenCalledWith("/status");
    expect(remoteApiMock.post).toHaveBeenCalledOnce();
    expect(authApiMock.get).not.toHaveBeenCalled();
    expect(authApiMock.post).not.toHaveBeenCalled();
  });

  it("sends the connect-host payload unchanged to the remote server", async () => {
    isElectronMock.mockReturnValue(true);
    resolveRemoteHostIdMock.mockResolvedValue(41);

    await getGuacamoleTokenFromHost(9, "remote", {
      protocol: "rdp",
      login: {
        username: "admin",
        password: "secret",
        domain: "EXAMPLE",
      },
      syncId: "host-sync-id",
    });

    expect(remoteApiMock.post).toHaveBeenCalledWith("/connect-host/41", {
      canWait: true,
      protocol: "rdp",
      promptedUsername: "admin",
      promptedPassword: "secret",
      promptedDomain: "EXAMPLE",
    });
    expect(resolveRemoteHostIdMock).toHaveBeenCalledWith("host-sync-id");
  });

  it("sends the RD Gateway answers, and that it can show questions", async () => {
    isElectronMock.mockReturnValue(false);
    await getGuacamoleToken(
      {
        protocol: "rdp",
        hostname: "desk.inside",
        gateway: {
          certificate: "ab",
          fields: { "gateway-hostname": "gw.test" },
        },
      },
      "local",
    );
    expect(authApiMock.post).toHaveBeenCalledWith(
      "/token",
      expect.objectContaining({
        "gateway-hostname": "gw.test",
        gatewayCertificate: "ab",
        canAnswerGateway: true,
      }),
    );
  });

  it("says when this page can send a microphone", async () => {
    isElectronMock.mockReturnValue(false);
    const request = { protocol: "rdp", hostname: "desk.lan" } as const;
    await getGuacamoleToken({ ...request, microphone: true }, "local");
    await getGuacamoleToken({ ...request, microphone: false }, "local");
    const bodies = authApiMock.post.mock.calls
      .slice(-2)
      .map((call: unknown[]) => call[1]);
    expect(bodies[0]).toMatchObject({ canUseMicrophone: true });
    expect(bodies[1]).not.toHaveProperty("canUseMicrophone");
  });

  it("says when this browser plays H.264", async () => {
    isElectronMock.mockReturnValue(false);
    const sent = async (h264: boolean) => {
      authApiMock.post.mockClear();
      await getGuacamoleToken(
        { protocol: "rdp", hostname: "desk", h264 },
        "local",
      );
      await getGuacamoleTokenFromHost(9, "local", { protocol: "rdp", h264 });
      return (authApiMock.post.mock.calls as unknown[][]).map(
        ([, body]) => (body as { h264?: boolean }).h264,
      );
    };
    expect(await sent(true)).toEqual([true, true]);
    expect(await sent(false)).toEqual([undefined, undefined]);
  });

  it("sends an empty prompted domain for local RDP accounts", async () => {
    isElectronMock.mockReturnValue(false);

    await getGuacamoleTokenFromHost(9, "local", {
      protocol: "rdp",
      login: {
        username: "local-admin",
        password: "secret",
        domain: "",
      },
    });

    expect(authApiMock.post).toHaveBeenCalledWith("/connect-host/9", {
      canWait: true,
      protocol: "rdp",
      promptedUsername: "local-admin",
      promptedPassword: "secret",
      promptedDomain: "",
    });
  });

  it("sends picture and sound choices only when they differ from the host", async () => {
    isElectronMock.mockReturnValue(false);

    await getGuacamoleTokenFromHost(9, "local", {
      protocol: "rdp",
      syncId: null,
      tabInstanceId: "t1",
      choices: {
        quality: "auto",
        sound: true,
      },
    });
    expect(authApiMock.post).toHaveBeenLastCalledWith("/connect-host/9", {
      canWait: true,
      protocol: "rdp",
      tabInstanceId: "t1",
    });

    await getGuacamoleTokenFromHost(9, "local", {
      protocol: "rdp",
      syncId: null,
      tabInstanceId: "t1",
      choices: {
        quality: "low",
        sound: false,
      },
    });
    expect(authApiMock.post).toHaveBeenLastCalledWith("/connect-host/9", {
      canWait: true,
      protocol: "rdp",
      tabInstanceId: "t1",
      quality: "low",
      sound: false,
    });
  });

  // A host set to "This Device" is served by the embedded
  // backend, so its token has to come from there too -- and its id must not
  // be remapped onto a remote server that may not even be configured.
  it("asks the embedded backend when the host originates locally", async () => {
    isElectronMock.mockReturnValue(true);

    const token = await getGuacamoleTokenFromHost(9, "local", {
      protocol: "rdp",
    });

    expect(token.token).toBe("local-token");
    expect(authApiMock.post).toHaveBeenCalledWith("/connect-host/9", {
      canWait: true,
      protocol: "rdp",
    });
    expect(remoteApiMock.post).not.toHaveBeenCalled();
    expect(resolveRemoteHostIdMock).not.toHaveBeenCalled();
  });

  it("asks the embedded backend for a local origin", async () => {
    isElectronMock.mockReturnValue(true);

    const status = await getRemoteDesktopStatus("local");

    expect(status.enabled).toBe(false);
    expect(authApiMock.get).toHaveBeenCalledWith("/status");
    expect(remoteApiMock.get).not.toHaveBeenCalled();
  });

  it("uses the remote server for an explicitly remote origin", async () => {
    isElectronMock.mockReturnValue(true);

    resolveRemoteHostIdMock.mockResolvedValue(41);
    await getGuacamoleTokenFromHost(9, "remote", {
      protocol: "rdp",
      syncId: "sync-9",
    });

    expect(remoteApiMock.post).toHaveBeenCalledOnce();
    expect(authApiMock.post).not.toHaveBeenCalled();
  });

  it("does not fall back to a colliding local id when sync resolution fails", async () => {
    isElectronMock.mockReturnValue(true);
    resolveRemoteHostIdMock.mockResolvedValue(null);

    await expect(
      getGuacamoleTokenFromHost(9, "remote", {
        protocol: "rdp",
        syncId: "missing-sync-id",
      }),
    ).rejects.toThrow("The synced host does not exist on the remote server");
    expect(remoteApiMock.post).not.toHaveBeenCalled();
  });
});

it("looks up the session on the backend that issued its token", async () => {
  isElectronMock.mockReturnValue(true);
  const signal = new AbortController().signal;
  await getGuacamoleConnectionId("connect/id", "remote", signal);
  expect(remoteApiMock.get).toHaveBeenCalledWith("/connection/connect%2Fid", {
    signal,
  });
  expect(authApiMock.get).not.toHaveBeenCalled();
});

describe("saved host status routing", () => {
  it("maps the local host ID before probing the remote backend", async () => {
    isElectronMock.mockReturnValue(true);
    resolveRemoteHostIdMock.mockResolvedValue(41);
    await getRemoteDesktopStatus("remote", {
      hostId: 9,
      protocol: "rdp",
      syncId: "sync-9",
    });
    expect(resolveRemoteHostIdMock).toHaveBeenCalledWith("sync-9");
    expect(remoteApiMock.get).toHaveBeenCalledWith(
      "/status?hostId=41&protocol=rdp",
    );
    expect(authApiMock.get).not.toHaveBeenCalled();
  });

  it("keeps local IDs for local connections", async () => {
    isElectronMock.mockReturnValue(true);
    await getRemoteDesktopStatus("local", {
      hostId: 9,
      protocol: "vnc",
      syncId: "sync-9",
    });
    expect(authApiMock.get).toHaveBeenCalledWith(
      "/status?hostId=9&protocol=vnc",
    );
    expect(resolveRemoteHostIdMock).not.toHaveBeenCalled();
  });

  it("does not probe an unrelated remote ID when a synced host is missing", async () => {
    isElectronMock.mockReturnValue(true);
    resolveRemoteHostIdMock.mockResolvedValue(null);
    await expect(
      getRemoteDesktopStatus("remote", {
        hostId: 9,
        protocol: "rdp",
        syncId: "missing",
      }),
    ).rejects.toThrow("does not exist");
    expect(remoteApiMock.get).not.toHaveBeenCalled();
  });
});

describe("missing remote host identity", () => {
  it.each([undefined, null, ""])(
    "refuses a local ID without a sync ID (%s)",
    async (syncId) => {
      isElectronMock.mockReturnValue(true);
      resolveRemoteHostIdMock.mockResolvedValue(null);
      await expect(
        getGuacamoleTokenFromHost(9, "remote", { protocol: "rdp", syncId }),
      ).rejects.toThrow("does not exist");
      await expect(
        getRemoteDesktopStatus("remote", { hostId: 9, syncId }),
      ).rejects.toThrow("does not exist");
      expect(remoteApiMock.post).not.toHaveBeenCalled();
      expect(remoteApiMock.get).not.toHaveBeenCalled();
    },
  );
});

describe("the native RDP client", () => {
  it("tells the backend which host it is, and why it may not open", async () => {
    authApiMock.post.mockResolvedValueOnce({
      data: { success: true },
    } as never);
    const request = { hostId: 9, host: "192.0.2.1" };
    expect(await openNativeRdp(request)).toEqual({ success: true });
    expect(authApiMock.post).toHaveBeenCalledWith("/native-rdp", request);
    authApiMock.post.mockRejectedValueOnce({
      response: { data: { error: "no", code: "RECORDING_REQUIRED" } },
    });
    expect(await openNativeRdp(request)).toEqual({
      success: false,
      error: "features.session-recording.live.refused",
    });
    authApiMock.post.mockRejectedValueOnce(new Error("down"));
    await expect(openNativeRdp(request)).rejects.toThrow("down");
  });
});

describe("a host that is being woken", () => {
  const waking = { data: { waking: true } } as never;
  beforeEach(() => {
    isElectronMock.mockReturnValue(false);
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  it("is asked again until it is up", async () => {
    authApiMock.post.mockResolvedValueOnce(waking);
    authApiMock.post.mockResolvedValueOnce(waking);
    const onWaking = vi.fn();
    const token = getGuacamoleTokenFromHost(9, "local", {
      protocol: "rdp",
      syncId: null,
      wake: { onWaking, stale: () => false },
    });
    await vi.advanceTimersByTimeAsync(6_000);
    expect((await token).token).toBe("local-token");
    expect(onWaking).toHaveBeenCalledTimes(2);
    expect(authApiMock.post).toHaveBeenCalledTimes(3);
    expect(authApiMock.post.mock.calls[0]).toEqual([
      "/connect-host/9",
      { canWait: true, protocol: "rdp" },
    ]);
  });

  it("is left alone once the tab closed", async () => {
    authApiMock.post.mockResolvedValueOnce(waking);
    let stale = false;
    const token = getGuacamoleTokenFromHost(9, "local", {
      protocol: "rdp",
      syncId: null,
      wake: { onWaking: () => (stale = true), stale: () => stale },
    });
    await vi.advanceTimersByTimeAsync(3_000);
    await token;
    expect(authApiMock.post).toHaveBeenCalledTimes(1);
  });
});

describe("what a session may do", () => {
  it("is read from the host until the server answers", () => {
    expect(hostLimits({})).toEqual({
      copy: true,
      download: true,
      upload: true,
      drive: false,
    });
    expect(
      hostLimits({
        "disable-copy": true,
        "disable-download": "true",
        "enable-drive": "true",
      }),
    ).toEqual({ copy: false, download: false, upload: true, drive: true });
  });
});
