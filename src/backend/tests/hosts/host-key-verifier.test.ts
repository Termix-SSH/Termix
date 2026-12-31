import { EventEmitter } from "node:events";
import type { WebSocket } from "ws";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  forgetQuickConnectKeys,
  hasHostKeyMismatch,
  SSHHostKeyVerifier,
} from "../../hosts/host-key-verifier.js";
import { pluginEvents, TOPICS } from "../../plugins/events.js";

const repo = vi.hoisted(() => ({
  updateHostKey: vi.fn(async () => {}),
  storeHostKey: vi.fn(async () => {}),
  touchHostKeyLastVerified: vi.fn(async () => {}),
}));

vi.mock("../../database/repositories/factory.js", () => ({
  createCurrentHostResolutionRepository: () => repo,
}));
vi.mock("../../logging/logger.js", () => ({
  sshLogger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

function socketAnswering(action: "accept" | "reject") {
  const sent: string[] = [];
  const socket = new EventEmitter() as EventEmitter & {
    send: (data: string) => void;
  };
  socket.send = (data) => {
    sent.push(data);
    socket.emit(
      "message",
      Buffer.from(
        JSON.stringify({
          type: "host_key_verification_response",
          data: { action },
        }),
      ),
    );
  };
  return { socket: socket as unknown as WebSocket, sent };
}

async function verifyUnsaved(
  socket: WebSocket | null,
  key = "quick-key",
  userId = "user",
) {
  const verifier = await SSHHostKeyVerifier.createHostVerifier({
    hostId: null,
    ip: "10.0.0.5",
    port: 22,
    ws: socket,
    userId,
  });
  return new Promise<boolean>((resolve) => verifier(Buffer.from(key), resolve));
}

describe("quick connect host keys", () => {
  beforeEach(() => forgetQuickConnectKeys());

  it("asks the user and uses their answer", async () => {
    const no = socketAnswering("reject");
    expect(await verifyUnsaved(no.socket)).toBe(false);

    const yes = socketAnswering("accept");
    expect(await verifyUnsaved(yes.socket)).toBe(true);
    expect(yes.sent[0]).toContain("host_key_verification_required");
  });

  it("ignores an answer for a connection that is gone", async () => {
    const lost = vi.fn();
    process.on("unhandledRejection", lost);
    const verifier = await SSHHostKeyVerifier.createHostVerifier({
      hostId: null,
      ip: "10.0.0.5",
      port: 22,
      ws: socketAnswering("reject").socket,
      userId: "user",
    });
    const verify = vi.fn(() => {
      throw new TypeError("protocol._destruct is not a function");
    });
    verifier(Buffer.from("quick-key"), verify);
    await vi.waitFor(() => expect(verify).toHaveBeenCalledOnce());
    await new Promise((done) => setImmediate(done));
    process.off("unhandledRejection", lost);
    expect(lost).not.toHaveBeenCalled();
  });

  it("does not ask again for a key the user accepted", async () => {
    await verifyUnsaved(socketAnswering("accept").socket);

    const again = socketAnswering("reject");
    expect(await verifyUnsaved(again.socket)).toBe(true);
    expect(again.sent).toEqual([]);
  });

  it("asks again for another user", async () => {
    await verifyUnsaved(socketAnswering("accept").socket);

    const other = socketAnswering("reject");
    expect(await verifyUnsaved(other.socket, "quick-key", "other")).toBe(false);
    expect(other.sent[0]).toContain('"scenario":"new"');
  });

  it("warns when the key changes and keeps the old one on a reject", async () => {
    await verifyUnsaved(socketAnswering("accept").socket);

    const no = socketAnswering("reject");
    expect(await verifyUnsaved(no.socket, "new-key")).toBe(false);
    expect(no.sent[0]).toContain('"scenario":"changed"');

    const same = socketAnswering("reject");
    expect(await verifyUnsaved(same.socket)).toBe(true);
    expect(same.sent).toEqual([]);
  });

  it("refuses when there is no socket to ask on", async () => {
    expect(await verifyUnsaved(null)).toBe(false);
  });

  it("lets Files use a key the user accepted in a terminal", async () => {
    await verifyUnsaved(socketAnswering("accept").socket);

    expect(await verifyUnsaved(null)).toBe(true);
    expect(await verifyUnsaved(null, "new-key")).toBe(false);
    expect(await verifyUnsaved(null, "quick-key", "other")).toBe(false);
  });
});

const pinned = {
  hostKeyFingerprint: Buffer.from("old-key").toString("hex"),
  hostKeyType: "ssh-ed25519",
  hostKeyAlgorithm: "sha256",
  hostKeyChangedCount: 0,
  name: "bastion",
};

async function verifyJumpHop(socket: WebSocket | null, key: string) {
  const verifier = await SSHHostKeyVerifier.createHostVerifier({
    hostId: 7,
    ip: "10.0.0.1",
    port: 22,
    ws: socket,
    userId: "user",
    isJumpHost: true,
    preloadedHost: pinned,
  });
  return new Promise<boolean>((resolve) => verifier(Buffer.from(key), resolve));
}

describe("jump host key changes", () => {
  beforeEach(() => {
    repo.updateHostKey.mockClear();
  });

  it("refuses a changed key and keeps the pin when nobody can be asked", async () => {
    const heard: unknown[] = [];
    const off = pluginEvents.on(TOPICS.hostKeyChanged, (payload) => {
      heard.push(payload);
    });
    expect(await verifyJumpHop(null, "new-key")).toBe(false);
    expect(hasHostKeyMismatch(7)).toBe(true);
    expect(repo.updateHostKey).not.toHaveBeenCalled();
    off();
    // Alerts hear about it, with both fingerprints.
    expect(heard).toEqual([
      expect.objectContaining({
        hostId: 7,
        oldFingerprint: expect.any(String),
        newFingerprint: expect.any(String),
      }),
    ]);
  });

  it("asks the user and only replaces the pin when they accept", async () => {
    const no = socketAnswering("reject");
    expect(await verifyJumpHop(no.socket, "new-key")).toBe(false);
    expect(no.sent[0]).toContain("host_key_changed");
    expect(repo.updateHostKey).not.toHaveBeenCalled();

    const yes = socketAnswering("accept");
    expect(await verifyJumpHop(yes.socket, "new-key")).toBe(true);
    expect(hasHostKeyMismatch(7)).toBe(false);
    expect(repo.updateHostKey).toHaveBeenCalledTimes(1);
  });

  it("still accepts the pinned key without asking", async () => {
    expect(await verifyJumpHop(null, "old-key")).toBe(true);
  });
});
