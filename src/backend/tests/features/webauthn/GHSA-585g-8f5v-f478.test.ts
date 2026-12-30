/** GHSA-585g-8f5v-f478 */
import { afterEach, expect, it, vi } from "vitest";

vi.mock("../../../crypto/system-crypto.js", () =>
  import("../../fixtures/feature-harness.js").then((m) => m.mockSystemCrypto),
);
vi.mock("../../../database/repositories/factory.js", () =>
  import("../../fixtures/feature-harness.js").then(
    (m) => m.mockRepositoryFactory,
  ),
);
vi.mock("../../../auth/core-auth.js", () =>
  import("../../fixtures/feature-harness.js").then((m) => m.mockCoreAuth),
);
vi.mock("../../../audit/audit-logger.js", () =>
  import("../../fixtures/feature-harness.js").then((m) => m.mockAuditLogger),
);
vi.mock("../../../database/db/connection.js", () => ({ getDb: vi.fn() }));

import {
  startFeature,
  type FeatureServer,
} from "../../fixtures/feature-harness.js";
import { getLoginMethod } from "../../../auth/registry.js";
import { manifest } from "../../../features/webauthn/manifest.js";
import { migrations } from "../../../features/webauthn/migrations.js";

let server: FeatureServer;
afterEach(() => server.close());

const NAMES = ["has-a-passkey", "has-none", "nobody", undefined];

function withoutChallenge(status: number, options: unknown): string {
  return JSON.stringify({
    status,
    options: { ...(options as object), challenge: null },
  });
}

it("gives the same passkey options whatever username is typed", async () => {
  server = await startFeature({
    manifest,
    migrations,
    load: () => import("../../../features/webauthn/index.js"),
    users: ["has-a-passkey", "has-none"],
    headers: { origin: "https://termix.test" },
  });
  server.sqlite.exec(`INSERT INTO p_webauthn_credentials
    (id, user_id, name, credential_id, public_key, counter, user_verification, created_at)
    VALUES ('1', 'has-a-passkey', 'Laptop', 'Y3JlZC0x', 'AQID', 0, 'preferred', '2026-01-01')`);

  const method = getLoginMethod("passkey");
  if (!method?.options) throw new Error("passkey method not registered");
  const answers: string[] = [];
  for (const username of NAMES) {
    const body = username ? { username } : {};
    const route = await server.request("POST", "/authenticate/options", {
      user: "",
      body,
    });
    const step = await method.options(
      { body, query: {}, headers: { origin: "https://termix.test" } },
      null,
    );
    answers.push(
      withoutChallenge(route.status, route.body.options),
      withoutChallenge(200, step.publicKey),
    );
  }
  expect(new Set(answers).size).toBe(1);
  expect(answers[0]).not.toContain("Y3JlZC0x");
});
