import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../utils/system-crypto.js", () =>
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
vi.mock("../../../utils/login-rate-limiter.js", () =>
  import("../../fixtures/feature-harness.js").then(
    (m) => m.mockLoginRateLimiter,
  ),
);
vi.mock("../../../utils/audit-logger.js", () =>
  import("../../fixtures/feature-harness.js").then((m) => m.mockAuditLogger),
);
vi.mock("../../../database/db/index.js", () => ({ getDb: vi.fn() }));

import {
  featureCoreMocks,
  startFeature,
  type FeatureServer,
} from "../../fixtures/feature-harness.js";
import {
  clearAuthPolicies,
  evaluateAuthPolicy,
  hasAuthPolicies,
  provideAuthPolicy,
} from "../../../auth/policy.js";
import { manifest } from "../../../features/totp/manifest.js";
import { migrations } from "../../../features/totp/migrations.js";
import { decideRule, readRule, RULE_KEY } from "../../../features/totp/rule.js";

const load = () => import("../../../features/totp/index.js");

function login(external = false) {
  return {
    userId: "u1",
    methodId: external ? "oidc" : "password",
    external,
    deviceType: "web" as const,
    trustedDevice: false,
    mfaSatisfied: false,
    secondFactors: [],
  };
}

let server: FeatureServer | null = null;

afterEach(async () => {
  await server?.close();
  server = null;
  clearAuthPolicies();
  featureCoreMocks.reset();
});

describe("readRule", () => {
  it("keeps the two known rules and treats anything else as off", () => {
    expect(readRule("always")).toBe("always");
    expect(readRule("new-device")).toBe("new-device");
    expect(readRule("off")).toBe("off");
    expect(readRule(undefined)).toBe("off");
    expect(readRule("sometimes")).toBe("off");
    expect(readRule(true)).toBe("off");
  });
});

describe("decideRule", () => {
  it("asks for nothing when off", () => {
    expect(decideRule("off", login(), true)).toEqual({});
  });

  it("asks local logins for the factor", () => {
    expect(decideRule("always", login(), false)).toEqual({
      secondFactor: "always",
    });
    expect(decideRule("new-device", login(), false)).toEqual({
      secondFactor: "new-device",
    });
  });

  it("leaves single sign-on alone unless factors run after it", () => {
    expect(decideRule("always", login(true), false)).toEqual({});
    expect(decideRule("always", login(true), true)).toEqual({
      secondFactor: "always",
    });
  });
});

describe("the rule in the totp feature", () => {
  it("is off by default, so nobody is forced after the upgrade", async () => {
    server = await startFeature({ manifest, migrations, load });
    expect(hasAuthPolicies()).toBe(true);
    expect(await server.ctx.settings.get(RULE_KEY)).toBe("off");
    expect((await evaluateAuthPolicy(login())).secondFactor).toBeNull();
  });

  it("follows the admin setting", async () => {
    server = await startFeature({ manifest, migrations, load });
    await server.ctx.settings.set(RULE_KEY, "always");
    expect((await evaluateAuthPolicy(login())).secondFactor).toBe("always");
    await server.ctx.settings.set(RULE_KEY, "new-device");
    expect((await evaluateAuthPolicy(login())).secondFactor).toBe("new-device");
  });

  it("keeps external logins exempt unless the core switch is on", async () => {
    server = await startFeature({ manifest, migrations, load });
    await server.ctx.settings.set(RULE_KEY, "always");
    expect((await evaluateAuthPolicy(login(true))).secondFactor).toBeNull();
    featureCoreMocks.coreSettings.second_factor_after_external_login = "true";
    expect((await evaluateAuthPolicy(login(true))).secondFactor).toBe("always");
  });

  it("joins another login rule and the strictest one wins", async () => {
    server = await startFeature({ manifest, migrations, load });
    provideAuthPolicy("other", {
      evaluate: () => ({ secondFactor: "new-device" }),
    });
    expect((await evaluateAuthPolicy(login())).secondFactor).toBe("new-device");
    await server.ctx.settings.set(RULE_KEY, "always");
    expect((await evaluateAuthPolicy(login())).secondFactor).toBe("always");
    await server.ctx.settings.set(RULE_KEY, "off");
    expect((await evaluateAuthPolicy(login())).secondFactor).toBe("new-device");
  });

  it("drops the rule when the feature stops", async () => {
    server = await startFeature({ manifest, migrations, load });
    await server.close();
    server = null;
    expect(hasAuthPolicies()).toBe(false);
  });
});
