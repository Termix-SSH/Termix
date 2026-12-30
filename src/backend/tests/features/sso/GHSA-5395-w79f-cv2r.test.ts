import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { generate } from "selfsigned";
import { MAX_PENDING } from "../../../features/sso/pending-store.js";
import { CORE_RATE_LIMITS } from "../../../http/rate-limit.js";
import { OIDC_CONFIG, startServer, type TestServer } from "./helpers.js";

let server: TestServer;

beforeEach(async () => {
  server = await startServer();
});

afterEach(async () => {
  await server.close();
  vi.useRealTimers();
});

const keys = async (prefix: string) =>
  ((await server.mock.ctx.kv.list()) as string[]).filter((key) =>
    key.startsWith(prefix),
  );

async function add(type: "oidc" | "saml") {
  const cert = (await generate([{ name: "commonName", value: "idp" }])).cert;
  const created = await server.request("POST", "/providers", {
    body: {
      name: type,
      type,
      config:
        type === "oidc"
          ? OIDC_CONFIG
          : {
              saml_entry_point: "https://idp.example/sso",
              saml_idp_cert: cert,
            },
    },
  });
  expect(created.status).toBe(201);
  return created.body.id as number;
}

async function begin(id: number) {
  const started = await server.request("GET", `/start?provider=${id}`);
  expect(started.status).toBe(302);
  const params = new URL(started.location!).searchParams;
  return params.get("state") ?? params.get("RelayState")!;
}

const answer = (state: string) =>
  server.request("POST", "/saml/acs", {
    form: { RelayState: state, SAMLResponse: "PHg+" },
  });

describe("waiting logins", () => {
  it("keeps one posted answer per login", async () => {
    const state = await begin(await add("saml"));
    for (let i = 0; i < 5; i++) expect((await answer(state)).status).toBe(303);
    expect(await keys("saml-resp:")).toHaveLength(1);
  });

  it("clears posted answers nobody came back for", async () => {
    const id = await add("saml");
    expect((await answer(await begin(id))).status).toBe(303);
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 5 * 60 * 1000 });
    const second = await begin(id);
    expect((await answer(second)).status).toBe(303);
    expect(await keys("saml-resp:")).toHaveLength(1);
  });

  it("takes a posted answer only for a SAML login", async () => {
    const state = await begin(await add("oidc"));
    expect((await answer(state)).location).toMatch(/\?error=/);
    expect(await keys("saml-resp:")).toHaveLength(0);
  });

  it("never keeps more waiting logins than the limit", async () => {
    const id = await add("oidc");
    const createdAt = Date.now() - 1000;
    for (let i = 0; i < MAX_PENDING + 50; i++) {
      await server.mock.ctx.kv.set(`state:old-${i}`, { createdAt });
    }
    const state = await begin(id);
    const waiting = await keys("state:");
    expect(waiting.length).toBeLessThanOrEqual(MAX_PENDING);
    expect(waiting).toContain(`state:${state}`);
  });

  it("limits how often one address can start", () => {
    for (const path of [
      "/users/auth/oidc/start",
      "/plugin-api/sso/start",
      "/plugin-api/sso/saml/acs",
    ]) {
      expect(
        CORE_RATE_LIMITS.some((rule) => rule.perIp && rule.path.test(path)),
      ).toBe(true);
    }
  });
});
