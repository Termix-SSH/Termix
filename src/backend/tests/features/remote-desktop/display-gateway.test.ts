import { describe, expect, it, vi } from "vitest";
import {
  createDisplayGateway,
  usesBuiltinEngine,
} from "../../../features/remote-desktop/display-gateway.js";
import type { ShareVisit } from "../../../features/session-sharing/visits.js";
import { GuacamoleTokenService } from "../../../features/remote-desktop/token-service.js";

describe("usesBuiltinEngine", () => {
  const none = () => false;

  it("follows the engine mode for a new session", () => {
    const token = { connection: { type: "rdp" as const, settings: {} } };
    expect(usesBuiltinEngine(token, "builtin", none)).toBe(true);
    expect(usesBuiltinEngine(token, "guacd", none)).toBe(false);
  });

  it("keeps a host with its own guacd on guacd", () => {
    const token = {
      connection: { type: "rdp" as const, guacdHost: "g", settings: {} },
    };
    expect(usesBuiltinEngine(token, "builtin", none)).toBe(false);
  });

  it("sends a join to wherever its session lives", () => {
    const token = { connection: { join: "$a", settings: {} } };
    expect(usesBuiltinEngine(token, "guacd", (id) => id === "$a")).toBe(true);
    expect(usesBuiltinEngine(token, "builtin", none)).toBe(false);
  });
});

describe("createDisplayGateway", () => {
  function setup() {
    const tokens = new GuacamoleTokenService();
    const builtin = { has: () => false, handleUpgrade: vi.fn() };
    const guacd = { handleUpgrade: vi.fn() };
    const admitViewer = vi.fn<(ticket: string) => Promise<ShareVisit | null>>(
      async () => null,
    );
    const gateway = createDisplayGateway({
      tokens,
      mode: () => "builtin",
      builtin,
      guacd,
      admitViewer,
    });
    const socket = {
      write: vi.fn(),
      destroy: vi.fn(),
      on: vi.fn(),
      off: vi.fn(),
    };
    return { tokens, builtin, guacd, gateway, socket, admitViewer };
  }

  const request = (token: string) =>
    ({ url: `/display?token=${encodeURIComponent(token)}` }) as never;

  it("refuses a missing, forged or spent token", () => {
    const { tokens, gateway, socket, builtin, guacd } = setup();
    gateway({ url: "/display" } as never, socket as never, Buffer.alloc(0));
    gateway(request("nope"), socket as never, Buffer.alloc(0));
    const token = tokens.createRdpToken("h", "u", "p");
    gateway(request(token), socket as never, Buffer.alloc(0));
    gateway(request(token), socket as never, Buffer.alloc(0));
    expect(socket.destroy).toHaveBeenCalledTimes(3);
    expect(socket.write.mock.calls[0][0]).toContain("401");
    expect(builtin.handleUpgrade).toHaveBeenCalledOnce();
    expect(guacd.handleUpgrade).not.toHaveBeenCalled();
  });

  it("sends a per-host guacd token to guacd", () => {
    const { tokens, gateway, socket, guacd } = setup();
    const token = tokens.createRdpToken("h", "u", "p", { guacdHost: "g" });
    gateway(request(token), socket as never, Buffer.alloc(0));
    expect(guacd.handleUpgrade).toHaveBeenCalledOnce();
    expect(guacd.handleUpgrade.mock.calls[0][3]).toMatchObject({
      connection: { guacdHost: "g" },
    });
  });

  it("lets a share's viewer in with a ticket for that session only", async () => {
    const { tokens, gateway, socket, guacd, admitViewer } = setup();
    const visit = (sessionId: string) => ({
      shareId: "s",
      sessionId,
      protocol: "rdp",
      readOnly: true,
      viewer: { userId: null, label: "Guest" },
      entered: vi.fn(),
      left: vi.fn(),
    });
    const go = () =>
      gateway(
        request(tokens.createJoinToken("$a", false, "ticket")),
        socket as never,
        Buffer.alloc(0),
      );

    go();
    await vi.waitFor(() => expect(socket.destroy).toHaveBeenCalledTimes(1));
    const other = visit("$b");
    admitViewer.mockResolvedValue(other);
    go();
    await vi.waitFor(() => expect(socket.destroy).toHaveBeenCalledTimes(2));
    expect(other.left).toHaveBeenCalled();
    expect(guacd.handleUpgrade).not.toHaveBeenCalled();

    const right = visit("$a");
    admitViewer.mockResolvedValue(right);
    go();
    await vi.waitFor(() => expect(guacd.handleUpgrade).toHaveBeenCalled());
    expect(admitViewer).toHaveBeenLastCalledWith("ticket");
    expect(guacd.handleUpgrade.mock.calls[0][4]).toBe(right);
  });
});
