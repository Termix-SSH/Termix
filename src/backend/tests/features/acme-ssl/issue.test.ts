/** Whole orders against a small certificate authority in memory. */

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../crypto/system-crypto.js", () =>
  import("../../fixtures/feature-harness.js").then((m) => m.mockSystemCrypto),
);

import {
  issueCertificate,
  retryAfter,
} from "../../../features/acme-ssl/issue.js";
import type { OutboundFetch } from "../../../features/acme-ssl/cloudflare.js";
import type { AcmeSettings } from "../../../features/acme-ssl/settings.js";
import {
  clearChallengesForTests,
  lookupChallenge,
} from "../../../tls/acme-challenges.js";
import { sealForPlugin } from "../../../plugins/plugin-seal.js";

const CA = "https://ca.lan/directory";
const PROBLEM = "urn:ietf:params:acme:error:";
const base: AcmeSettings = {
  autoRenew: true,
  domain: "termix.example.com",
  email: "",
  provider: "custom",
  directoryUrl: CA,
  challengeType: "http-01",
  cloudflareToken: "",
};

const json = (body: unknown, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      "replay-nonce": Math.random().toString(36).slice(2),
      ...headers,
    },
  });

/** The answers an ACME server gives, with one of them swapped per test. */
function certificateAuthority(
  swap: Record<string, (body: Record<string, unknown>) => Response> = {},
  known = false,
) {
  const seen = {
    calls: [] as string[],
    account: null as Record<string, unknown> | null,
    accountKey: null as unknown,
    names: null as unknown,
    orders: [] as Array<Record<string, unknown>>,
    answer: null as string | null,
    privateHosts: [] as unknown[],
    cloudflare: [] as Array<{ method: string; url: string; body: unknown }>,
    txtWhileChecked: false,
  };
  const token = "tok_EN-1";
  let checked = false;

  const steps: Record<string, (body: Record<string, unknown>) => Response> = {
    directory: () =>
      json({
        newNonce: "https://ca.lan/nonce",
        newAccount: "https://ca.lan/account",
        newOrder: "https://ca.lan/order",
        meta: { profiles: { classic: "", shortlived: "" } },
      }),
    nonce: () => json({}),
    account: (body) => {
      seen.account = body;
      return json({ status: "valid" }, known ? 200 : 201, {
        location: "https://ca.lan/acct/1",
      });
    },
    // Pebble refuses an update with nothing in it.
    acct: (body) =>
      body.contact || body.status
        ? json({ status: "valid" })
        : refusal("malformed"),
    order: (body) => {
      seen.names = body.identifiers;
      seen.orders.push(body);
      return json(
        {
          status: "pending",
          identifiers: body.identifiers,
          authorizations: ["https://ca.lan/authz"],
          finalize: "https://ca.lan/finalize",
        },
        201,
        { location: "https://ca.lan/order/1" },
      );
    },
    authz: () =>
      json({
        status: checked ? "valid" : "pending",
        identifier: { type: "dns", value: base.domain },
        challenges: ["http-01", "dns-01"].map((type) => ({
          type,
          token,
          status: checked ? "valid" : "pending",
          url: `https://ca.lan/challenge`,
        })),
      }),
    challenge: () => {
      checked = true;
      seen.answer ??= lookupChallenge(token);
      seen.txtWhileChecked ||=
        seen.cloudflare.some((call) => call.method === "POST") &&
        !seen.cloudflare.some((call) => call.method === "DELETE");
      return json({ type: "http-01", status: "valid", url: "", token });
    },
    finalize: () =>
      json({ status: "valid", certificate: "https://ca.lan/cert" }, 200, {
        location: "https://ca.lan/order/1",
      }),
    cert: () => new Response("THE CERTIFICATE", { status: 200 }),
  };

  const fetch: OutboundFetch = async (url, init, privateHosts) => {
    const address = new URL(String(url));
    if (address.hostname === "api.cloudflare.com") {
      const method = init?.method ?? "GET";
      seen.cloudflare.push({
        method,
        url: address.pathname + address.search,
        body: init?.body ? JSON.parse(String(init.body)) : null,
      });
      return json({
        success: true,
        result:
          method === "GET"
            ? address.search.includes("name=example.com")
              ? [{ id: "zone1", name: "example.com" }]
              : []
            : { id: "record1" },
      });
    }
    seen.privateHosts.push(privateHosts);
    const step = address.pathname.split("/")[1];
    seen.calls.push(step);
    const sent = init?.body ? JSON.parse(String(init.body)) : null;
    const read = (part: string) =>
      part ? JSON.parse(Buffer.from(part, "base64url").toString()) : {};
    if (step === "account") seen.accountKey = read(sent.protected).jwk;
    return (swap[step] ?? steps[step])(sent ? read(sent.payload) : {});
  };
  return { fetch, seen };
}

let store: Map<string, unknown>;
const warn = vi.fn();

const issue = (
  fetch: OutboundFetch,
  settings: Partial<AcmeSettings> = {},
  replaces: string | null = null,
): ReturnType<typeof issueCertificate> =>
  issueCertificate(
    { ...base, ...settings },
    {
      kv: {
        get: async (key: string) => store.get(key) ?? null,
        set: async (key: string, value: unknown) => void store.set(key, value),
      } as never,
      warn,
      fetch,
      dnsWaitMs: 0,
      networkWaitMs: 1,
    },
    replaces,
  );

const refusal = (type: string, status = 400, headers = {}) =>
  json({ type: PROBLEM + type, detail: `about ${type}` }, status, headers);

beforeEach(() => {
  store = new Map();
  warn.mockClear();
  clearChallengesForTests();
});

describe("an order", () => {
  it("proves the domain on port 80 and brings back the certificate", async () => {
    const { fetch, seen } = certificateAuthority();
    const issued = await issue(fetch, { email: "me@example.com" });

    expect(issued.certificate).toBe("THE CERTIFICATE");
    expect(issued.privateKey).toContain("PRIVATE KEY");
    expect(seen.names).toEqual([{ type: "dns", value: "termix.example.com" }]);
    expect(seen.account).toMatchObject({
      contact: ["mailto:me@example.com"],
      termsOfServiceAgreed: true,
    });
    // Answered while the check ran, gone after it.
    expect(seen.answer).toMatch(/^tok_EN-1\./);
    expect(lookupChallenge("tok_EN-1")).toBeNull();
  });

  it("only lets your own authority be on a private address", async () => {
    const own = certificateAuthority();
    await issue(own.fetch);
    expect(own.seen.privateHosts[0]).toEqual(["ca.lan"]);

    const seen: unknown[] = [];
    await expect(
      issue(
        async (_url, _init, hosts) => {
          seen.push(hosts);
          throw new Error("Private destinations are not allowed");
        },
        { provider: "letsencrypt" },
      ),
    ).rejects.toMatchObject({ code: "directoryPrivate" });
    expect(seen).toEqual([[]]);
  });

  it("for an IP address asks for the short profile", async () => {
    for (const domain of ["203.0.113.7", "2a00:1450::1"]) {
      const { fetch, seen } = certificateAuthority();
      await issue(fetch, { domain });
      expect(seen.orders).toEqual([
        {
          identifiers: [{ type: "ip", value: domain }],
          profile: "shortlived",
        },
      ]);
    }
    // step-ca knows no profiles.
    const own = certificateAuthority({
      directory: () =>
        json({
          newNonce: "https://ca.lan/nonce",
          newAccount: "https://ca.lan/account",
          newOrder: "https://ca.lan/order",
        }),
    });
    await issue(own.fetch, { domain: "192.168.1.5" });
    expect(own.seen.orders[0]).not.toHaveProperty("profile");
  });

  it("names the certificate it replaces", async () => {
    const { fetch, seen } = certificateAuthority();
    await issue(fetch, {}, "key.serial");
    expect(seen.orders).toEqual([
      {
        identifiers: [{ type: "dns", value: base.domain }],
        replaces: "key.serial",
      },
    ]);
  });

  it("goes on without that when it was replaced before", async () => {
    const orders: unknown[] = [];
    const authority = certificateAuthority({
      order: (body) => {
        orders.push(body.replaces);
        return body.replaces
          ? refusal("alreadyReplaced", 409)
          : json(
              {
                status: "pending",
                identifiers: body.identifiers,
                authorizations: ["https://ca.lan/authz"],
                finalize: "https://ca.lan/finalize",
              },
              201,
              { location: "https://ca.lan/order/1" },
            );
      },
    });
    const issued = await issue(authority.fetch, {}, "key.serial");
    expect(issued.certificate).toBe("THE CERTIFICATE");
    expect(orders).toEqual(["key.serial", undefined]);
  });

  it("goes without an email", async () => {
    const { fetch, seen } = certificateAuthority();
    await issue(fetch);
    expect(seen.account?.contact ?? []).toEqual([]);
  });

  it("keeps one account key, sealed", async () => {
    const first = certificateAuthority();
    await issue(first.fetch);
    const stored = store.get("account") as { sealedKey: string };
    expect(stored.sealedKey).toMatch(/^psenc:v1:acme-ssl:/);

    const second = certificateAuthority({}, true);
    await issue(second.fetch);
    expect(second.seen.accountKey).toEqual(first.seen.accountKey);
  });

  it("uses the account key a 26.12 plugin saved", async () => {
    const acme = await import("acme-client");
    const key = (await acme.crypto.createPrivateKey()).toString();
    store.set("account", {
      directoryUrl: CA,
      sealedKey: await sealForPlugin("acme-ssl", key),
      url: "https://ca.lan/acct/1",
    });
    const { fetch, seen } = certificateAuthority();
    await issue(fetch);
    expect((seen.accountKey as { n: string }).n).toBe(
      (acme.crypto.getJwk(key) as { n: string }).n,
    );
  });

  it("proves the domain with a Cloudflare record and removes it", async () => {
    const { fetch, seen } = certificateAuthority();
    await issue(fetch, {
      challengeType: "dns-cloudflare",
      cloudflareToken: "cf",
    });
    expect(seen.txtWhileChecked).toBe(true);
    expect(seen.cloudflare.find((call) => call.method === "POST")).toEqual({
      method: "POST",
      url: "/client/v4/zones/zone1/dns_records",
      body: expect.objectContaining({
        type: "TXT",
        name: "_acme-challenge.termix.example.com",
      }),
    });
    expect(seen.cloudflare.at(-1)).toMatchObject({
      method: "DELETE",
      url: "/client/v4/zones/zone1/dns_records/record1",
    });
  });
});

describe("a refusal", () => {
  it.each([
    ["connection", "http-01", "unreachable"],
    ["dns", "http-01", "noDns"],
    ["unauthorized", "http-01", "wrongAnswer"],
    ["unauthorized", "dns-cloudflare", "dnsCheck"],
    ["caa", "http-01", "caa"],
  ] as const)("of the check for %s with %s is %s", async (type, how, code) => {
    const { fetch, seen } = certificateAuthority({
      challenge: () =>
        json({
          type: how === "http-01" ? "http-01" : "dns-01",
          status: "invalid",
          token: "tok_EN-1",
          error: { type: PROBLEM + type, detail: `about ${type}` },
        }),
    });
    await expect(
      issue(fetch, { challengeType: how, cloudflareToken: "cf" }),
    ).rejects.toMatchObject({ code, detail: `about ${type}` });
    expect(lookupChallenge("tok_EN-1")).toBeNull();
    if (how !== "http-01") {
      expect(seen.cloudflare.at(-1)?.method).toBe("DELETE");
    }
  });

  it.each([
    ["rejectedIdentifier", "rejected"],
    ["somethingNew", "other"],
  ])("of the order for %s is %s", async (type, code) => {
    const { fetch } = certificateAuthority({ order: () => refusal(type) });
    await expect(issue(fetch)).rejects.toMatchObject({ code });
  });

  it.each([
    ["invalidContact", "email"],
    ["externalAccountRequired", "accountRequired"],
  ])("of the account for %s is %s", async (type, code) => {
    const { fetch } = certificateAuthority({ account: () => refusal(type) });
    await expect(issue(fetch)).rejects.toMatchObject({ code });
  });

  it("for too many requests ends at once and says when to come back", async () => {
    const { fetch, seen } = certificateAuthority({
      order: () => refusal("rateLimited", 429, { "retry-after": "86400" }),
    });
    const failure = await issue(fetch).catch((error) => error);
    expect(failure).toMatchObject({ code: "rateLimited" });
    expect(failure.retryAt.getTime()).toBeGreaterThan(Date.now() + 80_000_000);
    expect(seen.calls.filter((call) => call === "order")).toHaveLength(1);
  });

  it("with a stale nonce is asked again", async () => {
    let first = true;
    const authority = certificateAuthority({
      account: () => {
        if (!first) {
          return json({ status: "valid" }, 201, {
            location: "https://ca.lan/acct/1",
          });
        }
        first = false;
        return refusal("badNonce");
      },
    });
    expect((await issue(authority.fetch)).certificate).toBe("THE CERTIFICATE");
  });
});

describe("a certificate authority that is down", () => {
  it("is tried three times", async () => {
    let calls = 0;
    await expect(
      issue(async () => {
        calls++;
        throw new TypeError("fetch failed", {
          cause: new Error("connect ECONNREFUSED"),
        });
      }),
    ).rejects.toMatchObject({
      code: "directory",
      detail: "connect ECONNREFUSED",
    });
    expect(calls).toBe(3);
  });

  it("never makes Termix wait for as long as it asks", async () => {
    const { fetch } = certificateAuthority({
      directory: () =>
        new Response("down", {
          status: 503,
          headers: { "retry-after": "7200" },
        }),
    });
    await expect(issue(fetch)).rejects.toMatchObject({
      code: "directory",
      detail: "HTTP 503",
      retryAt: expect.any(Date),
    });
  });

  it("is told apart from one with a bad certificate", async () => {
    await expect(
      issue(async () => {
        throw new TypeError("fetch failed", {
          cause: Object.assign(new Error("self-signed certificate"), {
            code: "DEPTH_ZERO_SELF_SIGNED_CERT",
          }),
        });
      }),
    ).rejects.toMatchObject({ code: "directoryTls" });
  });
});

describe("Cloudflare", () => {
  const cloudflare = (answer: () => Response | Promise<Response>) => {
    const authority = certificateAuthority();
    return issue(
      (url, init, hosts) =>
        String(url).includes("cloudflare")
          ? Promise.resolve(answer())
          : authority.fetch(url, init, hosts),
      { challengeType: "dns-cloudflare", cloudflareToken: "cf" },
    );
  };

  it("says when the token is refused or sees no zone", async () => {
    await expect(
      cloudflare(() =>
        json({ success: false, errors: [{ message: "Invalid token" }] }, 403),
      ),
    ).rejects.toMatchObject({
      code: "cloudflareToken",
      detail: "Invalid token",
    });
    await expect(
      cloudflare(() => json({ success: true, result: [] })),
    ).rejects.toMatchObject({ code: "cloudflareZone" });
    await expect(
      cloudflare(() => new Response("oops", { status: 500 })),
    ).rejects.toMatchObject({ code: "cloudflare", detail: "HTTP 500" });
    await expect(
      cloudflare(() => Promise.reject(new Error("no route"))),
    ).rejects.toMatchObject({ code: "cloudflare", detail: "no route" });
  });
});

describe("retryAfter", () => {
  it("reads seconds and dates", () => {
    const now = Date.parse("2026-12-22T12:00:00Z");
    expect(retryAfter("60", now)).toEqual(new Date(now + 60_000));
    expect(retryAfter("Tue, 22 Dec 2026 13:00:00 GMT", now)).toEqual(
      new Date(now + 3_600_000),
    );
    expect(retryAfter("soon", now)).toBeNull();
    expect(retryAfter(null, now)).toBeNull();
  });
});
