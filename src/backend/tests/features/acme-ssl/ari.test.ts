import "reflect-metadata";

import { webcrypto } from "node:crypto";
import * as x509 from "@peculiar/x509";
import { describe, expect, it } from "vitest";
import {
  askRenewalTime,
  certificateId,
  pickTime,
} from "../../../features/acme-ssl/ari.js";
import type { OutboundFetch } from "../../../features/acme-ssl/cloudflare.js";
import type { AcmeSettings } from "../../../features/acme-ssl/settings.js";
import { selfSignedPair } from "../../tls/test-certs.js";

x509.cryptoProvider.set(webcrypto as unknown as Crypto);

const HOUR = 3_600_000;
const now = new Date("2026-12-23T12:00:00Z");
const settings: AcmeSettings = {
  autoRenew: true,
  domain: "termix.example.com",
  email: "",
  provider: "custom",
  directoryUrl: "https://ca.lan/directory",
  challengeType: "http-01",
  cloudflareToken: "",
};

/** The example certificate of RFC 9773, appendix A, by its two numbers. */
async function certificate(keyId: string, serialNumber: string) {
  const algorithm = {
    name: "ECDSA",
    namedCurve: "P-256",
    hash: "SHA-256",
  };
  const keys = (await webcrypto.subtle.generateKey(algorithm, true, [
    "sign",
    "verify",
  ])) as webcrypto.CryptoKeyPair;
  const cert = await x509.X509CertificateGenerator.create({
    serialNumber,
    subject: "CN=a",
    issuer: "CN=ca",
    notBefore: new Date(now.getTime() - HOUR),
    notAfter: new Date(now.getTime() + HOUR),
    signingKey: keys.privateKey,
    publicKey: keys.publicKey,
    signingAlgorithm: algorithm,
    extensions: [new x509.AuthorityKeyIdentifierExtension(keyId)],
  });
  return cert.toString("pem");
}

const example = () =>
  certificate("69885b6b87464041e1b37b847ba0ae2cde01c8d4", "0087654321");
const ID = "aYhba4dGQEHhs3uEe6CuLN4ByNQ.AIdlQyE";

const json = (body: unknown, headers = {}, status = 200) =>
  new Response(JSON.stringify(body), { status, headers });

function authority(answer: () => Response) {
  const urls: string[] = [];
  const fetch: OutboundFetch = async (url) => {
    urls.push(String(url));
    return String(url).endsWith("/directory")
      ? json({ renewalInfo: "https://ca.lan/ari/" })
      : answer();
  };
  return {
    urls,
    ask: async () =>
      askRenewalTime(settings, await example(), now, {
        fetch,
        networkWaitMs: 1,
      }),
  };
}

const window = {
  start: "2027-01-02T04:00:00Z",
  end: "2027-01-03T04:00:00Z",
};
const hoursFromNow = (at: Date) => (at.getTime() - now.getTime()) / HOUR;

describe("certificateId", () => {
  it("is the one from the RFC", async () => {
    expect(certificateId(await example())).toBe(ID);
  });

  it("is null when the issuer's key is not named", async () => {
    expect(certificateId((await selfSignedPair()).certificate)).toBeNull();
    expect(certificateId("nothing")).toBeNull();
  });
});

describe("askRenewalTime", () => {
  it("brings back the window and when to ask again", async () => {
    const { ask, urls } = authority(() =>
      json(
        { suggestedWindow: window, explanationURL: "https://ca.lan/why" },
        { "retry-after": "21600" },
      ),
    );
    const answer = await ask();
    expect(urls.at(-1)).toBe(`https://ca.lan/ari/${ID}`);
    expect(answer).toMatchObject({
      certificateId: ID,
      window: { start: new Date(window.start), end: new Date(window.end) },
      explanation: "https://ca.lan/why",
    });
    expect(hoursFromNow(answer.askAgainAt)).toBe(6);
  });

  it("asks between once a minute and once a day", async () => {
    const wait = async (seconds: string) =>
      hoursFromNow(
        (
          await authority(() =>
            json({ suggestedWindow: window }, { "retry-after": seconds }),
          ).ask()
        ).askAgainAt,
      );
    expect(await wait("1")).toBeCloseTo(1 / 60);
    expect(await wait("9999999")).toBe(24);
  });

  it.each([
    ["no window", () => json({})],
    [
      "a window that ends before it starts",
      () => json({ suggestedWindow: { start: window.end, end: window.start } }),
    ],
    ["no JSON", () => new Response("oops")],
    ["an unknown certificate", () => json({}, {}, 404)],
    ["a server that is down", () => json({}, {}, 503)],
  ])("has no window for %s", async (_name, answer) => {
    const got = await authority(answer).ask();
    expect(got.window).toBeNull();
    expect(got.certificateId).toBeNull();
    expect(hoursFromNow(got.askAgainAt)).toBe(6);
  });

  it("does not ask an authority without renewal information", async () => {
    const urls: string[] = [];
    const plain: OutboundFetch = async (url) => {
      urls.push(String(url));
      return json({});
    };
    const got = await askRenewalTime(settings, await example(), now, {
      fetch: plain,
    });
    expect(got.window).toBeNull();
    expect(urls).toEqual(["https://ca.lan/directory"]);
  });
});

it("pickTime stays in the window", () => {
  const range = { start: new Date(1000), end: new Date(2000) };
  expect(pickTime(range, 0)).toEqual(range.start);
  expect(pickTime(range, 0.25)).toEqual(new Date(1250));
  const any = pickTime(range).getTime();
  expect(any).toBeGreaterThanOrEqual(1000);
  expect(any).toBeLessThanOrEqual(2000);
});
