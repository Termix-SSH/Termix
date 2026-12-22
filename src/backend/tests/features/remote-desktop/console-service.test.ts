import { once } from "node:events";
import net from "node:net";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PluginContext } from "../../../plugins/sdk/backend.js";
import { createConsoleService } from "../../../features/remote-desktop/console-service.js";
import type { RemoteSessions } from "../../../features/remote-desktop/sessions.js";
import { GuacamoleTokenService } from "../../../features/remote-desktop/token-service.js";
import { setRunningTunnelsAccess } from "../../../features/tunnels/service.js";
import { recording } from "../../fixtures/recording.js";

vi.mock("../../../features/session-recording/policy.js", async (original) =>
  (await import("../../fixtures/recording.js")).policyMock(await original()),
);
vi.mock("../../../features/session-recording/recorder.js", async () =>
  (await import("../../fixtures/recording.js")).recorderMock(),
);

afterEach(() => {
  recording.reset();
  setRunningTunnelsAccess(null);
});

function setup(
  options: { access?: boolean; actor?: string | null; mode?: string } = {},
) {
  const close = vi.fn(async () => undefined);
  const forward = vi.fn(async () => ({
    bindHost: "127.0.0.1",
    bindPort: 41000,
    close,
  }));
  setRunningTunnelsAccess({ forward } as never);
  const record = vi.fn(async () => undefined);
  const ctx = {
    currentActor: () =>
      options.actor === undefined ? "user-1" : options.actor,
    hosts: {
      checkAccess: async () => ({ hasAccess: options.access ?? true }),
      get: async () => ({ name: "kvm", ip: "10.0.0.1" }),
    },
    audit: { record },
  } as unknown as PluginContext;
  const park = vi.fn();
  const tokens = new GuacamoleTokenService();
  const createVncToken = vi.spyOn(tokens, "createVncToken");
  const service = createConsoleService({
    ctx,
    log: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } as never,
    tokens,
    sessions: { park } as unknown as RemoteSessions,
    guacd: () => ({ host: "guacd", port: 4822 }),
    engineMode: () => (options.mode ?? "builtin") as "builtin",
  });
  return { service, forward, park, createVncToken, record };
}

describe("remote-desktop.console", () => {
  it("tunnels through the host and mints a VNC token", async () => {
    const { service, forward, park, createVncToken, record } = setup();
    const result = await service.open({
      hostId: 3,
      port: 5900,
      password: "secret",
    });
    expect(result.token).toBeTruthy();
    expect(forward).toHaveBeenCalledWith(
      3,
      expect.objectContaining({ targetHost: "127.0.0.1", targetPort: 5900 }),
      expect.anything(),
    );
    expect(park).toHaveBeenCalledTimes(1);
    const [host, , password, settings, , meta] = createVncToken.mock.calls[0];
    expect(host).toBe("127.0.0.1");
    expect(password).toBe("secret");
    expect(settings).toEqual({ port: 41000, builtin: false });
    expect(meta).toMatchObject({
      hostId: 3,
      ownerUserId: "user-1",
      protocol: "vnc",
    });
    expect(record).toHaveBeenCalled();
  });

  it("leaves guacd out of a console that is recorded", async () => {
    recording.policy.on = true;
    const { service, createVncToken } = setup({ mode: "guacd" });
    const result = await service.open({ hostId: 3, port: 5900 });
    expect(result.sessionId).toBeTruthy();
    expect(createVncToken.mock.calls[0][3]).toMatchObject({ builtin: true });
  });

  it("uses the address the host gave", async () => {
    const { service, forward } = setup();
    await service.open({ hostId: 3, address: "10.1.1.1", port: 5901 });
    expect(forward).toHaveBeenCalledWith(
      3,
      expect.objectContaining({ targetHost: "10.1.1.1", targetPort: 5901 }),
      expect.anything(),
    );
  });

  it("refuses a caller with no access to the host", async () => {
    const { service, forward } = setup({ access: false });
    await expect(service.open({ hostId: 3, port: 5900 })).rejects.toThrow(
      "Host not found",
    );
    expect(forward).not.toHaveBeenCalled();
  });

  it("needs a signed in caller", async () => {
    const { service } = setup({ actor: null });
    await expect(service.open({ hostId: 3, port: 5900 })).rejects.toThrow();
  });

  it("refuses a bad port", async () => {
    const { service, forward } = setup();
    await expect(service.open({ hostId: 3, port: 70000 })).rejects.toThrow();
    expect(forward).not.toHaveBeenCalled();
  });

  it("serves a stream another feature has, one per connection", async () => {
    const { service, park, createVncToken, record } = setup();
    const dispose = vi.fn();
    const dial = vi.fn(async () => {
      const stream = new PassThrough();
      stream.write("RFB 003.008\n");
      return stream;
    });
    const result = await service.openStream({
      hostId: 3,
      name: "web",
      password: "ticket",
      dial,
      dispose,
    });
    expect(result).toEqual({
      token: expect.any(String),
      sessionId: expect.any(String),
    });
    const [, , password, settings] = createVncToken.mock.calls[0];
    expect(password).toBe("ticket");
    const socket = net.connect((settings as { port: number }).port);
    const [first] = await once(socket, "data");
    expect(String(first)).toBe("RFB 003.008\n");
    expect(dial).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({ resourceName: "web" }),
    );
    const [, closers] = park.mock.calls[0];
    closers[0]();
    await once(socket, "close");
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it("drops the viewer when the stream cannot be opened", async () => {
    const { service, createVncToken, park } = setup();
    await service.openStream({
      hostId: 3,
      name: "web",
      password: "ticket",
      dial: async () => {
        throw new Error("gone");
      },
      dispose: vi.fn(),
    });
    const settings = createVncToken.mock.calls[0][3] as { port: number };
    const socket = net.connect(settings.port);
    socket.on("error", () => undefined);
    socket.resume();
    await once(socket, "close");
    park.mock.calls[0][1][0]();
  });

  it("refuses a stream to someone without the host", async () => {
    const { service } = setup({ access: false });
    const dial = vi.fn();
    await expect(
      service.openStream({
        hostId: 3,
        name: "web",
        password: "x",
        dial,
        dispose: vi.fn(),
      }),
    ).rejects.toThrow("Host not found");
  });
});
