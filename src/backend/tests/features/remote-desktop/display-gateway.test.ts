import { describe, expect, it, vi } from "vitest";
import { createDisplayGateway } from "../../../features/remote-desktop/display-gateway.js";
import type { ShareVisit } from "../../../features/session-sharing/visits.js";
import { GuacamoleTokenService } from "../../../features/remote-desktop/token-service.js";

describe("createDisplayGateway", () => {
  function setup() {
    const tokens = new GuacamoleTokenService();
    const engine = { handleUpgrade: vi.fn() };
    const admitViewer = vi.fn<(ticket: string) => Promise<ShareVisit | null>>(
      async () => null,
    );
    const gateway = createDisplayGateway({
      tokens,
      engine,
      admitViewer,
    });
    const socket = {
      write: vi.fn(),
      destroy: vi.fn(),
      on: vi.fn(),
      off: vi.fn(),
    };
    return { tokens, engine, gateway, socket, admitViewer };
  }

  const request = (token: string) =>
    ({ url: `/display?token=${encodeURIComponent(token)}` }) as never;

  it("refuses a missing, forged or spent token", () => {
    const { tokens, gateway, socket, engine } = setup();
    gateway({ url: "/display" } as never, socket as never, Buffer.alloc(0));
    gateway(request("nope"), socket as never, Buffer.alloc(0));
    const token = tokens.createRdpToken("h", "u", "p");
    gateway(request(token), socket as never, Buffer.alloc(0));
    gateway(request(token), socket as never, Buffer.alloc(0));
    expect(socket.destroy).toHaveBeenCalledTimes(3);
    expect(socket.write.mock.calls[0][0]).toContain("401");
    expect(engine.handleUpgrade).toHaveBeenCalledOnce();
  });

  it("lets a share's viewer in with a ticket for that session only", async () => {
    const { tokens, gateway, socket, engine, admitViewer } = setup();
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
    expect(engine.handleUpgrade).not.toHaveBeenCalled();

    const right = visit("$a");
    admitViewer.mockResolvedValue(right);
    go();
    await vi.waitFor(() => expect(engine.handleUpgrade).toHaveBeenCalled());
    expect(admitViewer).toHaveBeenLastCalledWith("ticket");
    expect(engine.handleUpgrade.mock.calls[0][4]).toBe(right);
  });
});
