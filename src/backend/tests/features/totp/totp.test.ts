import { afterEach, describe, expect, it, vi } from "vitest";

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
vi.mock("../../../auth/login-rate-limiter.js", () =>
  import("../../fixtures/feature-harness.js").then(
    (m) => m.mockLoginRateLimiter,
  ),
);
vi.mock("../../../auth/fresh-check.js", () =>
  import("../../fixtures/feature-harness.js").then((m) => m.mockFreshCheck),
);
vi.mock("../../../audit/audit-logger.js", () =>
  import("../../fixtures/feature-harness.js").then((m) => m.mockAuditLogger),
);
vi.mock("../../../database/db/connection.js", () => ({ getDb: vi.fn() }));

import {
  featureCoreMocks,
  startFeature,
  type FeatureServer,
} from "../../fixtures/feature-harness.js";
import { getSecondFactor } from "../../../auth/registry.js";
import { manifest } from "../../../features/totp/manifest.js";
import { migrations } from "../../../features/totp/migrations.js";
import { base32Decode, hotp } from "../../../auth/totp.js";
import {
  generateBackupCode,
  normalizeCode,
} from "../../../features/totp/totp.js";

type TestServer = FeatureServer;

const load = () => import("../../../features/totp/index.js");

async function startServer(
  options: { refuseEnrollment?: string; loginAttemptLimit?: number } = {},
): Promise<TestServer> {
  const started = await startFeature({ manifest, migrations, load });
  if (options.refuseEnrollment) {
    featureCoreMocks.refuseEnrollment = options.refuseEnrollment;
  }
  if (options.loginAttemptLimit) {
    featureCoreMocks.loginAttemptLimit = options.loginAttemptLimit;
  }
  return started;
}

let server: TestServer | null = null;

afterEach(async () => {
  await server?.close();
  server = null;
});

// Each step is accepted once, so tests that need several codes take later ones.
const codeFor = (secret: string, step = 0) =>
  hotp(base32Decode(secret), Math.floor(Date.now() / 30_000) + step);

async function enrol(target: TestServer, user = "user-1") {
  const setup = await target.request("POST", "/setup", { user, body: {} });
  expect(setup.status).toBe(200);
  const secret: string = setup.body.secret;
  const enable = await target.request("POST", "/enable", {
    user,
    body: { totp_code: codeFor(secret) },
  });
  expect(enable.status).toBe(200);
  return { secret, backupCodes: enable.body.backup_codes as string[] };
}

function factor(_target: TestServer) {
  const registered = getSecondFactor("totp", "totp");
  if (!registered) throw new Error("totp factor not registered");
  return registered;
}

describe("login step", () => {
  it("tells the login screen to draw one code field", async () => {
    server = await startServer();
    expect(factor(server).prompt).toEqual({
      kind: "code",
      field: "totp_code",
      labelKey: "challenge.enterCode",
    });
  });
});

describe("enrolment", () => {
  it("sets up, enables, records the enrolment and reports status", async () => {
    server = await startServer();
    expect((await server.request("GET", "/status")).body).toEqual({
      enabled: false,
    });

    const setup = await server.request("POST", "/setup", { body: {} });
    expect(setup.body.qr_code).toMatch(/^data:image\/png;base64,/);
    expect(setup.body.secret).toMatch(/^[A-Z2-7]+$/);

    const wrong = await server.request("POST", "/enable", {
      body: { totp_code: "000000" },
    });
    expect(wrong.status).toBe(401);
    expect(await factor(server).isEnrolled("user-1")).toBe(false);

    const enable = await server.request("POST", "/enable", {
      body: { totp_code: codeFor(setup.body.secret) },
    });
    expect(enable.status).toBe(200);
    expect(enable.body.backup_codes).toHaveLength(8);
    expect(featureCoreMocks.enrollments.has("user-1:totp")).toBe(true);
    expect((await server.request("GET", "/status")).body).toEqual({
      enabled: true,
    });
  });

  it("stores the secret sealed, never in the clear", async () => {
    server = await startServer();
    const { secret } = await enrol(server);
    const row = server.sqlite
      .prepare("SELECT * FROM p_totp_enrollments WHERE user_id = 'user-1'")
      .get() as Record<string, string | null>;
    expect(row.secret).not.toContain(secret);
    expect(row.secret).toMatch(/^psenc:v1:totp:/);
    expect(row.pending_secret).toBeNull();
  });

  it("asks for the factor already in use before it turns on", async () => {
    server = await startServer();
    const setup = await server.request("POST", "/setup", { body: {} });
    const body = { totp_code: codeFor(setup.body.secret) };
    featureCoreMocks.factorProved = false;
    const refused = await server.request("POST", "/enable", { body });
    expect(refused.status).toBe(403);
    expect(refused.body.code).toBe("STEP_UP_REQUIRED");

    featureCoreMocks.factorProved = true;
    expect((await server.request("POST", "/enable", { body })).status).toBe(
      200,
    );
  });

  it("leaves nothing enrolled when the secret can't be saved", async () => {
    server = await startServer();
    const setup = await server.request("POST", "/setup", { body: {} });
    server.sqlite.exec(
      `CREATE TRIGGER no_save BEFORE UPDATE ON p_totp_enrollments
       BEGIN SELECT RAISE(ABORT, 'disk full'); END`,
    );
    const enable = await server.request("POST", "/enable", {
      body: { totp_code: codeFor(setup.body.secret) },
    });
    expect(enable.status).toBe(500);
    expect(featureCoreMocks.enrollments.has("user-1:totp")).toBe(false);
  });

  it("refuses enable before setup and when already on", async () => {
    server = await startServer();
    expect(
      (
        await server.request("POST", "/enable", {
          body: { totp_code: "123456" },
        })
      ).status,
    ).toBe(400);
    const { secret } = await enrol(server);
    expect(
      (
        await server.request("POST", "/enable", {
          body: { totp_code: codeFor(secret) },
        })
      ).status,
    ).toBe(400);
  });

  it("leaves nothing enabled when core refuses the enrolment", async () => {
    server = await startServer({
      refuseEnrollment: "Cannot enable 2FA while password login is disabled.",
    });
    const setup = await server.request("POST", "/setup", { body: {} });
    const enable = await server.request("POST", "/enable", {
      body: { totp_code: codeFor(setup.body.secret) },
    });
    expect(enable.status).toBe(409);
    expect(enable.body.error).toMatch(/password login/);
    expect(await factor(server).isEnrolled("user-1")).toBe(false);
  });

  it("adds another authenticator only with a valid code", async () => {
    server = await startServer();
    const { secret } = await enrol(server);
    expect((await server.request("POST", "/setup", { body: {} })).status).toBe(
      400,
    );
    expect(
      (
        await server.request("POST", "/setup", {
          body: { credential: "000000" },
        })
      ).status,
    ).toBe(401);
    const again = await server.request("POST", "/setup", {
      body: { credential: codeFor(secret, 1) },
    });
    expect(again.body).toMatchObject({ secret, additional: true });
  });

  it("disables with a code and removes the enrolment", async () => {
    server = await startServer();
    const { secret } = await enrol(server);
    expect(
      (
        await server.request("POST", "/disable", {
          body: { totp_code: "000000" },
        })
      ).status,
    ).toBe(401);
    const off = await server.request("POST", "/disable", {
      body: { totp_code: codeFor(secret, 1) },
    });
    expect(off.status).toBe(200);
    expect(featureCoreMocks.enrollments.has("user-1:totp")).toBe(false);
    expect(await factor(server).isEnrolled("user-1")).toBe(false);
  });

  it("replaces backup codes", async () => {
    server = await startServer();
    const { secret, backupCodes } = await enrol(server);
    const fresh = await server.request("POST", "/backup-codes", {
      body: { totp_code: codeFor(secret, 1) },
    });
    expect(fresh.body.backup_codes).toHaveLength(8);
    expect(
      await factor(server).verify("user-1", { totp_code: backupCodes[0] }),
    ).toBe(false);
    expect(
      await factor(server).verify("user-1", {
        totp_code: fresh.body.backup_codes[0],
      }),
    ).toBe(true);
  });

  it("keeps users apart", async () => {
    server = await startServer();
    await enrol(server, "user-1");
    expect(
      (await server.request("GET", "/status", { user: "user-2" })).body,
    ).toEqual({ enabled: false });
  });
});

describe("login", () => {
  it("verifies a current code and refuses a wrong one", async () => {
    server = await startServer();
    const { secret } = await enrol(server);
    expect(await factor(server).verify("user-1", { totp_code: "000000" })).toBe(
      false,
    );
    expect(
      await factor(server).verify("user-1", { totp_code: codeFor(secret, 1) }),
    ).toBe(true);
  });

  it("accepts a code only once, including the one that turned TOTP on", async () => {
    server = await startServer();
    const setup = await server.request("POST", "/setup", { body: {} });
    const secret: string = setup.body.secret;
    const first = codeFor(secret);
    await server.request("POST", "/enable", { body: { totp_code: first } });
    expect(await factor(server).verify("user-1", { totp_code: first })).toBe(
      false,
    );
    const next = codeFor(secret, 1);
    expect(await factor(server).verify("user-1", { totp_code: next })).toBe(
      true,
    );
    expect(await factor(server).verify("user-1", { totp_code: next })).toBe(
      false,
    );
    expect(
      await factor(server).verify("user-1", { totp_code: codeFor(secret, -1) }),
    ).toBe(false);
  });

  it("locks out wrong codes on the signed-in routes", async () => {
    server = await startServer({ loginAttemptLimit: 3 });
    const { secret } = await enrol(server);
    for (let i = 0; i < 3; i++) {
      const wrong = await server.request("POST", "/disable", {
        body: { totp_code: "000000" },
      });
      expect(wrong.status).toBe(401);
    }
    const locked = await server.request("POST", "/disable", {
      body: { totp_code: codeFor(secret, 1) },
    });
    expect(locked.status).toBe(429);
    expect(await factor(server).isEnrolled("user-1")).toBe(true);
  });

  it("accepts a backup code once when it comes twice at the same moment", async () => {
    server = await startServer();
    const { backupCodes } = await enrol(server);
    const both = await Promise.all([
      factor(server).verify("user-1", { totp_code: backupCodes[0] }),
      factor(server).verify("user-1", { totp_code: backupCodes[0] }),
    ]);
    expect(both.toSorted()).toEqual([false, true]);
    expect(
      await factor(server).verify("user-1", { totp_code: backupCodes[1] }),
    ).toBe(true);
  });

  it("accepts each backup code once, typed in any case", async () => {
    server = await startServer();
    const { backupCodes } = await enrol(server);
    const [first] = backupCodes;
    expect(
      await factor(server).verify("user-1", {
        totp_code: first.toLowerCase(),
      }),
    ).toBe(true);
    expect(await factor(server).verify("user-1", { totp_code: first })).toBe(
      false,
    );
    expect(
      await factor(server).verify("user-1", { totp_code: backupCodes[1] }),
    ).toBe(true);
  });

  it("refuses with a message when the user has no readable secret", async () => {
    server = await startServer();
    expect(
      await factor(server).verify("user-1", { totp_code: "123456" }),
    ).toMatchObject({ ok: false });
  });

  it("reset removes the enrolment, as the admin reset calls it", async () => {
    server = await startServer();
    const { secret } = await enrol(server);
    await factor(server).reset!("user-1");
    expect(await factor(server).isEnrolled("user-1")).toBe(false);
    expect(
      await factor(server).verify("user-1", { totp_code: codeFor(secret) }),
    ).toMatchObject({ ok: false });
  });

  it("drops the enrolment with the user", async () => {
    server = await startServer();
    await enrol(server);
    server.sqlite.exec("DELETE FROM users WHERE id = 'user-1'");
    expect(await factor(server).isEnrolled("user-1")).toBe(false);
  });
});

describe("manifest", () => {
  it("refuses a second factor the manifest does not list", async () => {
    await expect(
      startFeature({
        manifest: { ...manifest, contributes: { auth: {} } },
        migrations,
        load,
      }),
    ).rejects.toThrow(/contributes\.auth\.secondFactors/);
  });
});

describe("helpers", () => {
  it("makes backup codes from the unambiguous alphabet", () => {
    for (let i = 0; i < 50; i++) {
      expect(generateBackupCode()).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    }
  });

  it("normalises codes", () => {
    expect(normalizeCode(" abcd1234 ")).toBe("ABCD1234");
    expect(normalizeCode("ab-cd 12 34")).toBe("ABCD1234");
    expect(normalizeCode(42)).toBe("");
  });
});
