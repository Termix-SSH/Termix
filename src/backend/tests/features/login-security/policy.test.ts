import { describe, expect, it } from "vitest";
import {
  connectFactorApplies,
  decide,
  readRules,
  stricterRule,
} from "../../../features/login-security/policy.js";

const core = { sessionHours: 24, afterExternal: false };
const local = { external: false };
const sso = { external: true };

describe("login rules", () => {
  it("asks for nothing on a server that changed nothing", () => {
    expect(decide(readRules({}), local, core)).toEqual({});
    expect(decide(readRules({}), sso, core)).toEqual({});
  });

  it("turns odd stored values into the default", () => {
    expect(
      readRules({
        idleTimeoutMinutes: "soon",
        secondFactor: "sometimes",
        connectFactor: 1,
        connectFactorMinutes: 0,
        limitRemembered: "yes",
        newDeviceNotice: "yes",
      }),
    ).toEqual({
      idleTimeoutMinutes: 0,
      limitRemembered: false,
      rememberDevice: true,
      secondFactor: "off",
      connectFactor: "off",
      connectFactorMinutes: 60,
      newDeviceNotice: false,
    });
  });

  it("ends idle sessions on every kind of login", () => {
    const rules = readRules({ idleTimeoutMinutes: 15 });
    expect(decide(rules, local, core)).toEqual({ idleTimeoutSeconds: 900 });
    expect(decide(rules, sso, core)).toEqual({ idleTimeoutSeconds: 900 });
  });

  it("caps remembered sign-ins at the session length only when asked", () => {
    expect(
      decide(readRules({ limitRemembered: true }), sso, {
        ...core,
        sessionHours: 8,
      }),
    ).toEqual({ maxSessionSeconds: 8 * 3600 });
  });

  it("turns off remember me", () => {
    expect(decide(readRules({ rememberDevice: false }), local, core)).toEqual({
      allowRememberDevice: false,
    });
  });

  it("asks SSO and LDAP logins only when second factors run after them", () => {
    const rules = readRules({ secondFactor: "new-device" });
    expect(decide(rules, local, core).secondFactor).toBe("new-device");
    expect(decide(rules, sso, core).secondFactor).toBeUndefined();
    expect(
      decide(rules, sso, { ...core, afterExternal: true }).secondFactor,
    ).toBe("new-device");
  });

  it("picks the stricter of two rules", () => {
    expect(stricterRule("off", "off")).toBe("off");
    expect(stricterRule("new-device", "off")).toBe("new-device");
    expect(stricterRule("new-device", "always")).toBe("always");
    expect(stricterRule("always", "off")).toBe("always");
  });
});

describe("second factor before connecting", () => {
  const now = Date.parse("2026-12-21T12:00:00Z");
  const all = readRules({ connectFactor: "all", connectFactorMinutes: 10 });

  it("asks a person, never background work", () => {
    expect(
      connectFactorApplies(all, { interactive: true, stepUpAt: null }, now),
    ).toBe(true);
    expect(
      connectFactorApplies(all, { interactive: false, stepUpAt: null }, now),
    ).toBe(false);
  });

  it("asks again once the minutes are over", () => {
    const at = (minutes: number) => ({
      interactive: true,
      stepUpAt: now - minutes * 60_000,
    });
    expect(connectFactorApplies(all, at(9), now)).toBe(false);
    expect(connectFactorApplies(all, at(10), now)).toBe(true);
  });

  it("is off by default", () => {
    expect(
      connectFactorApplies(
        readRules({}),
        { interactive: true, stepUpAt: null },
        now,
      ),
    ).toBe(false);
  });
});
