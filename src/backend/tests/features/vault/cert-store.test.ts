import { describe, expect, it, vi } from "vitest";

vi.mock("../../../crypto/system-crypto.js", () =>
  import("../../fixtures/feature-harness.js").then((m) => m.mockSystemCrypto),
);

import { createMockCtx } from "../../../plugins/sdk/testing.js";
import { unsealForPlugin } from "../../../plugins/plugin-seal.js";
import { createCertStore } from "../../../features/vault/cert-store.js";
import { createFeatureDb, manifest } from "./helpers.js";
import { featureContextOf } from "../../fixtures/feature-context.js";

async function store() {
  const db = await createFeatureDb();
  db.sqlite.prepare("INSERT OR IGNORE INTO users (id) VALUES (?)").run("u");
  db.sqlite.prepare("INSERT OR IGNORE INTO ssh_data (id) VALUES (?)").run(1);
  const mock = createMockCtx({
    sandbox: true,
    pluginId: manifest.id,
    manifest,
    capabilities: manifest.capabilities,
    db: db.database,
  });
  return { db, certStore: createCertStore(await featureContextOf(mock)) };
}

describe("step-ca cert store", () => {
  const later = new Date(Date.now() + 3_600_000);

  it("returns a saved OpenSSH key", async () => {
    const { db, certStore } = await store();
    const privateKey = "-----BEGIN OPENSSH PRIVATE KEY-----\nx\n";
    await certStore.save("u", 1, { sshCert: "cert", privateKey }, later);
    expect(await certStore.get("u", 1)).toEqual({
      sshCert: "cert",
      privateKey,
      createdAt: expect.any(String),
    });
    db.close();
  });

  it("seals rows for the step-ca id, so certificates the plugin cached open", async () => {
    const { db, certStore } = await store();
    const privateKey = "-----BEGIN OPENSSH PRIVATE KEY-----\nx\n";
    await certStore.save("u", 1, { sshCert: "cert", privateKey }, later);
    const row = db.sqlite
      .prepare("SELECT ssh_cert, private_key FROM p_step_ca_certs")
      .get() as { ssh_cert: string; private_key: string };
    expect(row.ssh_cert).toMatch(/^psenc:v1:step-ca:/);
    expect(await unsealForPlugin("step-ca", row.ssh_cert)).toBe("cert");
    expect(await unsealForPlugin("vault", row.ssh_cert)).toBeNull();
    db.close();
  });

  it("drops a key ssh2 cannot read so the user signs in again", async () => {
    const { db, certStore } = await store();
    const privateKey = "-----BEGIN PRIVATE KEY-----\nx\n";
    await certStore.save("u", 1, { sshCert: "cert", privateKey }, later);
    expect(await certStore.get("u", 1)).toBeNull();
    db.close();
  });

  it("drops an expired certificate", async () => {
    const { db, certStore } = await store();
    const privateKey = "-----BEGIN OPENSSH PRIVATE KEY-----\nx\n";
    await certStore.save(
      "u",
      1,
      { sshCert: "cert", privateKey },
      new Date(Date.now() - 1000),
    );
    expect(await certStore.get("u", 1)).toBeNull();
    expect(
      db.sqlite.prepare("SELECT COUNT(*) AS n FROM p_step_ca_certs").get(),
    ).toEqual({ n: 0 });
    expect(await certStore.remove("u", 1)).toBe(false);
    db.close();
  });
});
