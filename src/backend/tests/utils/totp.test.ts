import { describe, expect, it } from "vitest";
import {
  base32Decode,
  base32Encode,
  generateTotpSecret,
  hotp,
  matchTotpStep,
  otpauthUrl,
  type OtpAlgorithm,
} from "../../utils/totp.js";

// Made by speakeasy 2.0.0, which wrote every secret before 27.1.
const SPEAKEASY_SECRET = "NNEFCKTPFFWD4UDOM4WHIRB2JM6EKYTUGU5FEVTMOQ3W6M2MIVXA";

describe("RFC test vectors", () => {
  it("matches RFC 4226 appendix D", () => {
    const key = Buffer.from("12345678901234567890");
    const codes = Array.from({ length: 10 }, (_, i) => hotp(key, i));
    expect(codes).toEqual([
      "755224",
      "287082",
      "359152",
      "969429",
      "338314",
      "254676",
      "287922",
      "162583",
      "399871",
      "520489",
    ]);
  });

  const seeds: Record<OtpAlgorithm, Buffer> = {
    sha1: Buffer.from("12345678901234567890"),
    sha256: Buffer.from("12345678901234567890123456789012"),
    sha512: Buffer.from(
      "1234567890123456789012345678901234567890123456789012345678901234",
    ),
  };
  it.each<[number, string, string, string]>([
    [59, "94287082", "46119246", "90693936"],
    [1111111109, "07081804", "68084774", "25091201"],
    [1111111111, "14050471", "67062674", "99943326"],
    [1234567890, "89005924", "91819424", "93441116"],
    [2000000000, "69279037", "90698825", "38618901"],
    [20000000000, "65353130", "77737706", "47863826"],
  ])("matches RFC 6238 appendix B at %i", (time, sha1, sha256, sha512) => {
    const counter = Math.floor(time / 30);
    const at = (algorithm: OtpAlgorithm) =>
      hotp(seeds[algorithm], counter, { digits: 8, algorithm });
    expect([at("sha1"), at("sha256"), at("sha512")]).toEqual([
      sha1,
      sha256,
      sha512,
    ]);
  });

  it("matches RFC 4648 base32, without padding", () => {
    const pairs = {
      "": "",
      f: "MY",
      fo: "MZXQ",
      foo: "MZXW6",
      foob: "MZXW6YQ",
      fooba: "MZXW6YTB",
      foobar: "MZXW6YTBOI",
    };
    for (const [text, encoded] of Object.entries(pairs)) {
      expect(base32Encode(Buffer.from(text))).toBe(encoded);
      expect(base32Decode(encoded).toString()).toBe(text);
    }
    expect(base32Decode("mzxw 6ytb-oi======").toString()).toBe("foobar");
    expect(() => base32Decode("0189")).toThrow(/base32/);
  });
});

describe("codes for secrets speakeasy made", () => {
  it.each([
    [1766000000, "384770"],
    [1766000030, "852634"],
    [1766000060, "216744"],
    [1111111109, "796691"],
    [2000000000, "091828"],
  ])("takes the code of %i", (time, code) => {
    expect(matchTotpStep(SPEAKEASY_SECRET, code, time * 1000)).toBe(
      Math.floor(time / 30),
    );
  });

  it("takes two steps on each side and no more", () => {
    const code = "384770";
    const step = Math.floor(1766000000 / 30);
    const at = (steps: number) =>
      matchTotpStep(SPEAKEASY_SECRET, code, (1766000000 + steps * 30) * 1000);
    expect([-3, -2, -1, 0, 1, 2, 3].map(at)).toEqual([
      null,
      step,
      step,
      step,
      step,
      step,
      null,
    ]);
  });

  it.each(["", "38477", "3847700", "38477A", " 384770", "３８４７７０"])(
    "refuses %j",
    (code) => {
      expect(matchTotpStep(SPEAKEASY_SECRET, code, 1766000000_000)).toBeNull();
    },
  );
});

describe("new secrets", () => {
  it("are 160 random bits in base32", () => {
    const secret = generateTotpSecret();
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(base32Decode(secret)).toHaveLength(20);
    expect(generateTotpSecret()).not.toBe(secret);
  });

  it("go into the address the QR code carries", () => {
    expect(otpauthUrl("ABC", "Termix (a&b?)")).toBe(
      "otpauth://totp/Termix%20(a%26b%3F)?secret=ABC",
    );
  });
});
