import { afterEach, describe, expect, it, vi } from "vitest";
import { startServer, type TestServer } from "./helpers";

vi.mock("../../../database/repositories/factory.js", async (actual) => ({
  ...(await actual<
    typeof import("../../../database/repositories/factory.js")
  >()),
  createCurrentHostResolutionRepository: () => ({
    findHostPlacement: async (id: number) =>
      id === 1
        ? { ownerId: "alice", name: "web", ip: "10.0.0.5", folder: null }
        : null,
  }),
}));

let server: TestServer | null = null;

afterEach(async () => {
  await server?.close();
  server = null;
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

describe("a changed host key", () => {
  it("raises one serious alert per change, with both fingerprints", async () => {
    server = await startServer({ settings: { announcements: false } });
    const change = {
      hostId: 1,
      oldFingerprint: "aa11",
      newFingerprint: "bb22",
    };
    const emit = async (payload: unknown) => {
      server!.mock.ctx.events.emit("host.key.changed", payload);
      await settle();
    };
    const items = async () =>
      (await server!.request("GET", "/items")).body.items as {
        id: number;
        severity: string;
        category: string;
        body: string;
      }[];

    await emit(change);
    await emit(change);
    const first = await items();
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({
      severity: "critical",
      category: "hosts.key_changed",
    });
    expect(first[0].body).toMatch(/Old: SHA256:/);
    expect(first[0].body).toMatch(/New: SHA256:/);

    // Still once after it was read; only another key is news.
    await server.request("POST", "/items/read", { body: { all: true } });
    await emit(change);
    expect(await items()).toHaveLength(1);
    await emit({ ...change, newFingerprint: "cc33" });
    expect(await items()).toHaveLength(2);

    await emit({ ...change, hostId: 99 });
    server.mock.ctx.events.emit("host.key.updated", { hostId: 1 });
    await settle();
    expect(await items()).toHaveLength(2);
  });
});
