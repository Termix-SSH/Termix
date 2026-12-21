import { beforeEach, describe, expect, it, vi } from "vitest";

const users = vi.hoisted(() => ({
  rows: new Map<string, { id: string; username: string }>(),
  update: vi.fn(),
}));
const updateLink = vi.hoisted(() => vi.fn(async () => null));

vi.mock("../../database/repositories/factory.js", () => ({
  createCurrentUserRepository: () => ({
    findById: async (id: string) => users.rows.get(id) ?? null,
    findByUsername: async (name: string) =>
      [...users.rows.values()].find((row) => row.username === name) ?? null,
    update: users.update,
  }),
}));
vi.mock("../../sync/client/link-store.js", () => ({ updateLink }));

const { registerCoreSyncEntities } = await import("../../sync/entities.js");
const { getEntity } = await import("../../plugins/sync-registry.js");
registerCoreSyncEntities();

const profile = getEntity("accountProfile") as unknown as {
  write: (userId: string, wire: Record<string, unknown>) => Promise<void>;
};
const wire = (username: string) => ({
  syncId: "accountProfile:singleton",
  remoteUserId: "remote-1",
  username,
  isAdmin: false,
  roles: [],
  permissions: [],
});

beforeEach(() => {
  users.rows = new Map([
    ["first", { id: "first", username: "admin" }],
    ["second", { id: "second", username: "server-1234" }],
  ]);
  vi.clearAllMocks();
});

describe("account profile from the server", () => {
  it("updates the link of the account being synced", async () => {
    await profile.write("second", wire("luke"));
    expect(updateLink).toHaveBeenCalledWith(
      expect.objectContaining({ remoteUsername: "luke" }),
      "second",
    );
    expect(users.update).toHaveBeenCalledWith("second", { username: "luke" });
  });

  it("keeps the local name when another account already has it", async () => {
    await profile.write("second", wire("admin"));
    expect(users.update).not.toHaveBeenCalled();
    expect(updateLink).toHaveBeenCalledWith(
      expect.objectContaining({ remoteUsername: "admin" }),
      "second",
    );
  });
});
