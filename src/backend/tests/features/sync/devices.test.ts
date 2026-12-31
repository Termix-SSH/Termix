import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createSyncDb } from "./sync-db.js";
import { createMockCtx, type TestDb } from "../../../plugins/sdk/testing.js";
import {
  createDeviceStore,
  type DeviceStore,
} from "../../../features/sync/devices.js";
import { devices } from "../../../features/sync/tables.js";
import { featureContextOf } from "../../fixtures/feature-context.js";

let db: TestDb;
let store: DeviceStore;

beforeEach(async () => {
  db = await createSyncDb();
  db.sqlite.exec(
    "INSERT INTO users (id, username) VALUES ('u1', 'u1'), ('u2', 'u2')",
  );
  const mock = createMockCtx({
    sandbox: true,
    pluginId: "sync",
    capabilities: ["db:own"],
    db: db.database,
  });
  const ctx = await featureContextOf(mock);
  store = createDeviceStore(ctx, ctx.db.define(devices));
});

afterEach(async () => {
  await db.close();
});

describe("devices", () => {
  it("keeps one row per device and updates it when it links again", async () => {
    await store.touch("u1", {
      clientType: "desktop",
      deviceId: "device-0001",
      name: "Laptop",
    });
    await store.touch("u1", {
      clientType: "desktop",
      deviceId: "device-0001",
      name: "Laptop 2",
    });
    expect(await store.list("u1")).toEqual([
      expect.objectContaining({
        deviceId: "device-0001",
        name: "Laptop 2",
        clientType: "desktop",
      }),
    ]);
  });

  it("does not keep a client without a device id", async () => {
    await store.touch("u1", { clientType: "cli", deviceId: null, name: "CLI" });
    expect(await store.list("u1")).toEqual([]);
  });

  it("only lists the account's own devices", async () => {
    await store.touch("u1", {
      clientType: "mobile",
      deviceId: "device-0001",
      name: "Phone",
    });
    await store.touch("u2", {
      clientType: "master",
      deviceId: "device-0002",
      name: "Master",
    });
    expect((await store.list("u1")).map((d) => d.name)).toEqual(["Phone"]);
    expect((await store.list("u2")).map((d) => d.clientType)).toEqual([
      "master",
    ]);
  });
});
