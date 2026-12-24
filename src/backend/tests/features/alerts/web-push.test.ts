import { createPublicKey, verify } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  createVapidStore,
  encryptPayload,
  generateVapidKeys,
  vapidAuthorization,
} from "../../../features/alerts/web-push.js";

/** RFC 8291 section 5 and appendix A. */
const RFC = {
  plaintext: "V2hlbiBJIGdyb3cgdXAsIEkgd2FudCB0byBiZSBhIHdhdGVybWVsb24",
  serverPrivate: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
  p256dh:
    "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  auth: "BTBZMqHH6r4Tts7J_aSIgg",
  salt: "DGv6ra1nlYgDCS1FRnbzlw",
  body: "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
};

describe("payload encryption", () => {
  it("matches the RFC 8291 example", () => {
    const body = encryptPayload(
      Buffer.from(RFC.plaintext, "base64url"),
      { p256dh: RFC.p256dh, auth: RFC.auth },
      {
        salt: Buffer.from(RFC.salt, "base64url"),
        privateKey: Buffer.from(RFC.serverPrivate, "base64url"),
      },
    );
    expect(body.toString("base64url")).toBe(RFC.body);
  });

  it("uses a new salt and key every time", () => {
    const subscription = { p256dh: RFC.p256dh, auth: RFC.auth };
    const once = encryptPayload(Buffer.from("hi"), subscription);
    const again = encryptPayload(Buffer.from("hi"), subscription);
    expect(once.subarray(0, 16)).not.toEqual(again.subarray(0, 16));
    expect(once.subarray(21, 86)).not.toEqual(again.subarray(21, 86));
  });
});

describe("VAPID", () => {
  it("signs a header the push service can check", () => {
    const keys = generateVapidKeys();
    const header = vapidAuthorization(
      keys,
      "https://push.example.com/send/abc",
      1_000_000,
    );
    const [, token, key] = header.match(/^vapid t=(\S+), k=(\S+)$/)!;
    expect(key).toBe(keys.publicKey);
    const [head, claims, signature] = token.split(".");
    expect(JSON.parse(Buffer.from(claims, "base64url").toString())).toEqual({
      aud: "https://push.example.com",
      exp: 1000 + 12 * 60 * 60,
      sub: "https://github.com/Termix-SSH/Termix",
    });
    const point = Buffer.from(key, "base64url");
    const publicKey = createPublicKey({
      format: "jwk",
      key: {
        kty: "EC",
        crv: "P-256",
        x: point.subarray(1, 33).toString("base64url"),
        y: point.subarray(33).toString("base64url"),
      },
    });
    expect(
      verify(
        "sha256",
        Buffer.from(`${head}.${claims}`),
        { key: publicKey, dsaEncoding: "ieee-p1363" },
        Buffer.from(signature, "base64url"),
      ),
    ).toBe(true);
  });

  it("makes its keys once and keeps them sealed", async () => {
    const kept = new Map<string, unknown>();
    const ctx = {
      kv: {
        get: async (key: string) => kept.get(key) ?? null,
        set: async (key: string, value: unknown) => {
          kept.set(key, value);
        },
      },
      secrets: {
        seal: async (value: string) =>
          `sealed:${Buffer.from(value).toString("base64")}`,
        unseal: async (value: string) =>
          Buffer.from(value.slice(7), "base64").toString(),
      },
    } as unknown as Parameters<typeof createVapidStore>[0];
    const first = await createVapidStore(ctx)();
    expect(String([...kept.values()][0])).not.toContain(first.privateKey);
    // A restart reads the same ones.
    expect(await createVapidStore(ctx)()).toEqual(first);
  });
});
