/** A share that was ended lets nobody back in with an address they still have. */
import { expect, it, vi } from "vitest";
import { createDisplayGateway } from "../../../features/remote-desktop/display-gateway.js";
import { GuacamoleTokenService } from "../../../features/remote-desktop/token-service.js";
import type { ShareRow } from "../../../features/session-sharing/repository.js";
import { createVisits } from "../../../features/session-sharing/visits.js";

function setup() {
  const share = {
    id: "a",
    sessionId: "$a",
    protocol: "rdp",
    permissionLevel: "read-only",
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  } as ShareRow;
  const state = { active: true };
  const visits = createVisits({
    repository: {
      findActiveById: async () => (state.active ? share : null),
      recordJoin: async () => {},
    },
    allowed: async () => true,
    onJoin: vi.fn(),
    log: { error: vi.fn() },
  });
  const tokens = new GuacamoleTokenService();
  const engine = { handleUpgrade: vi.fn() };
  const gateway = createDisplayGateway({
    tokens,
    engine,
    admitViewer: (ticket) => visits.admit(ticket),
  });
  const address = () =>
    tokens.createJoinToken(
      "$a",
      true,
      visits.issue("a", { userId: null, label: "Guest" }),
    );
  const open = async (token: string) => {
    const socket = {
      write: vi.fn(),
      destroy: vi.fn(),
      on: vi.fn(),
      off: vi.fn(),
    };
    const before = engine.handleUpgrade.mock.calls.length;
    const opened = () => engine.handleUpgrade.mock.calls.length - before;
    gateway(
      { url: `/display?token=${encodeURIComponent(token)}` } as never,
      socket as never,
      Buffer.alloc(0),
    );
    await vi.waitFor(() =>
      expect(socket.destroy.mock.calls.length + opened()).toBe(1),
    );
    return opened() === 1;
  };
  const end = () => {
    state.active = false;
    visits.end("a");
  };
  return { address, open, end };
}

it("GHSA-7cq4-hj44-q5m9: an address opens a shared screen once", async () => {
  const { address, open } = setup();
  const kept = address();
  expect(await open(kept)).toBe(true);
  expect(await open(kept)).toBe(false);
});

it("GHSA-7cq4-hj44-q5m9: no address works after the share ends", async () => {
  const { address, open, end } = setup();
  const kept = address();
  expect(await open(address())).toBe(true);
  end();
  expect(await open(kept)).toBe(false);
  expect(await open(address())).toBe(false);
});
