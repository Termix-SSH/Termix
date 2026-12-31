import { afterEach, describe, expect, it, vi } from "vitest";
import { readRoleMap } from "../../../../types/role-map.js";
import { roleSyncFor } from "../../../features/sso/oidc-protocol.js";
import {
  installIdp,
  OIDC_CONFIG,
  startServer,
  type TestServer,
} from "./helpers.js";

let server: TestServer | null = null;

afterEach(async () => {
  await server?.close();
  server = null;
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("readRoleMap", () => {
  it("reads one pair per line and OIDC_ROLE_MAP's comma form", () => {
    expect(readRoleMap("ops-team:ops\n\n dev : developers \r\n")).toEqual({
      pairs: [
        { group: "ops-team", role: "ops" },
        { group: "dev", role: "developers" },
      ],
      bad: [],
    });
    expect(readRoleMap("a:one,b:two").pairs).toEqual([
      { group: "a", role: "one" },
      { group: "b", role: "two" },
    ]);
  });

  it("keeps the commas of a group that is a DN", () => {
    expect(readRoleMap("cn=ops,ou=groups,dc=x:ops").pairs).toEqual([
      { group: "cn=ops,ou=groups,dc=x", role: "ops" },
    ]);
  });

  it("names the lines that are no pair", () => {
    expect(readRoleMap("ops\n:x\ny:\nok:role")).toEqual({
      pairs: [{ group: "ok", role: "role" }],
      bad: ["ops", ":x", "y:"],
    });
    expect(readRoleMap(undefined)).toEqual({ pairs: [], bad: [] });
  });
});

describe("roleSyncFor", () => {
  it("gives every role of a group that is mapped twice", () => {
    expect(roleSyncFor(["Ops"], "ops:one\nops:two\ndev:three")).toEqual({
      desired: ["one", "two"],
      managed: ["one", "two", "three"],
    });
  });

  it("still manages the role once the group is gone, so login removes it", () => {
    expect(roleSyncFor([], "ops:one")).toEqual({
      desired: [],
      managed: ["one"],
    });
  });

  it("leaves roles alone without a map, and lets OIDC_ROLE_MAP win", () => {
    expect(roleSyncFor(["ops"], "")).toBeUndefined();
    vi.stubEnv("OIDC_ROLE_MAP", "ops:from-env");
    expect(roleSyncFor(["ops"], "ops:saved")).toEqual({
      desired: ["from-env"],
      managed: ["from-env"],
    });
    expect(roleSyncFor(["ops"], "")?.desired).toEqual(["from-env"]);
  });
});

describe("a role map saved in the form", () => {
  async function provider(roleMap: string) {
    server = await startServer();
    return server.request("POST", "/providers", {
      body: {
        name: "Keycloak",
        type: "oidc",
        config: { ...OIDC_CONFIG, role_map: roleMap },
      },
    });
  }

  async function signIn(id: number, groups: string[]) {
    const s = server!;
    const idp = await installIdp();
    const started = await s.request("GET", `/start?provider=${id}`, {
      headers: { referer: "https://termix.test/login" },
    });
    const url = new URL(started.location!);
    idp.claims = {
      sub: "sub-1",
      name: "Alice",
      nonce: url.searchParams.get("nonce"),
      groups,
    };
    const cookie = started.setCookie
      .find((c) => c.startsWith("tmxp_sso_binding="))!
      .split(";")[0];
    const done = await s.request(
      "GET",
      `/callback?code=abc&state=${url.searchParams.get("state")}`,
      { headers: { cookie } },
    );
    expect(done.status).toBe(200);
    return done.body.identity.roles;
  }

  it("is applied at login and follows the groups at the next one", async () => {
    const created = await provider("ops-team:ops\ndev-team:developers");
    expect(created.status).toBe(201);
    const managed = ["ops", "developers"];
    expect(await signIn(created.body.id, ["ops-team"])).toEqual({
      desired: ["ops"],
      managed,
    });
    expect(await signIn(created.body.id, [])).toEqual({ desired: [], managed });
  });

  it("is refused with a line that is no pair", async () => {
    const created = await provider("ops-team:ops\njust-a-group");
    expect(created.status).toBe(400);
    expect(created.body.error).toContain("just-a-group");
  });

  it("tells the form when the environment sets it", async () => {
    await provider("ops-team:ops");
    const before = await server!.request("GET", "/providers");
    expect(before.body.envRoleMap).toBeNull();
    vi.stubEnv("OIDC_ROLE_MAP", "ops-team:env");
    const after = await server!.request("GET", "/providers");
    expect(after.body.envRoleMap).toBe("ops-team:env");
  });
});
