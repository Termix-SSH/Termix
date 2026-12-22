import { describe, expect, it } from "vitest";
import {
  checkSettings,
  cleanDomain,
  directoryUrlFor,
  isDomain,
  missingSetting,
  readSettings,
  type AcmeSettings,
} from "../../../features/acme-ssl/settings.js";

const base: AcmeSettings = {
  autoRenew: true,
  domain: "termix.example.com",
  email: "",
  provider: "letsencrypt",
  directoryUrl: "",
  challengeType: "http-01",
  cloudflareToken: "",
};

describe("the domain", () => {
  it("is found in what someone pastes", () => {
    expect(cleanDomain(" https://Termix.Example.com:8443/login ")).toBe(
      "termix.example.com",
    );
    expect(cleanDomain("termix.example.com.")).toBe("termix.example.com");
    expect(cleanDomain("*.example.com")).toBe("*.example.com");
    expect(cleanDomain("bücher.example")).toBe("xn--bcher-kva.example");
    expect(cleanDomain(5)).toBe("");
  });

  it("is a name a certificate authority can check", () => {
    const strict = { wildcard: false, local: false };
    expect(isDomain("termix.example.com", strict)).toBe(true);
    for (const bad of ["10.0.0.5", "termix", "a..b", "-a.com", "a b.com"]) {
      expect(isDomain(bad, strict), bad).toBe(false);
    }
    expect(isDomain("*.example.com", strict)).toBe(false);
    expect(isDomain("*.example.com", { wildcard: true, local: false })).toBe(
      true,
    );
    expect(isDomain("termix", { wildcard: false, local: true })).toBe(true);
  });
});

describe("checkSettings", () => {
  it("takes a good form", () => {
    expect(
      checkSettings(
        {
          domain: "termix.example.com",
          email: "me@example.com",
          directoryUrl: "https://ca.lan/directory",
          cloudflareToken: "abc_DEF-123",
        },
        base,
      ),
    ).toEqual({});
    expect(checkSettings({ autoRenew: false }, base)).toEqual({});
  });

  it("names every bad field", () => {
    expect(
      Object.keys(
        checkSettings(
          {
            domain: "*.example.com",
            email: "me",
            directoryUrl: "http://ca.lan/directory",
            cloudflareToken: "a b",
          },
          base,
        ),
      ).sort(),
    ).toEqual(["cloudflareToken", "directoryUrl", "domain", "email"]);
  });

  it("allows a wildcard with DNS and a short name on your own authority", () => {
    expect(
      checkSettings(
        { domain: "*.example.com", challengeType: "dns-cloudflare" },
        base,
      ),
    ).toEqual({});
    expect(
      checkSettings({ domain: "termix" }, { ...base, provider: "custom" }),
    ).toEqual({});
  });
});

describe("missingSetting", () => {
  it("finds what a request can't start without", () => {
    expect(missingSetting(base)).toBeNull();
    expect(missingSetting({ ...base, domain: "" })).toBe("domain");
    expect(missingSetting({ ...base, provider: "custom" })).toBe(
      "directoryUrl",
    );
    expect(missingSetting({ ...base, challengeType: "dns-cloudflare" })).toBe(
      "cloudflareToken",
    );
  });
});

describe("readSettings", () => {
  it("falls back to Let's Encrypt and port 80", async () => {
    const settings = await readSettings({
      settings: { get: async () => undefined } as never,
      log: {} as never,
    });
    expect(settings).toMatchObject({
      autoRenew: false,
      provider: "letsencrypt",
      challengeType: "http-01",
    });
    expect(directoryUrlFor(settings)).toBe(
      "https://acme-v02.api.letsencrypt.org/directory",
    );
    expect(
      directoryUrlFor({ ...settings, provider: "letsencrypt-staging" }),
    ).toContain("staging");
  });

  it("counts a token that no longer opens as missing", async () => {
    const errors: string[] = [];
    const settings = await readSettings({
      settings: {
        get: async (key: string) => {
          if (key === "cloudflareToken") throw new Error("bad key");
          return undefined;
        },
      } as never,
      log: { error: (message: string) => errors.push(message) } as never,
    });
    expect(settings.cloudflareToken).toBe("");
    expect(errors).toHaveLength(1);
  });
});
