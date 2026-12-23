import { createHmac } from "node:crypto";

const UNITS: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86_400 };

const encode = (value: object) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");

/**
 * Tokens as the old jsonwebtoken library wrote them, built by hand so the
 * tests never sign with the code they check.
 */
export const jwt = {
  sign(
    claims: object,
    secret: string,
    { expiresIn }: { expiresIn: string | number },
  ): string {
    const iat = Math.floor(Date.now() / 1000);
    const seconds =
      typeof expiresIn === "number"
        ? expiresIn
        : parseInt(expiresIn, 10) * UNITS[expiresIn.slice(-1)];
    const exp = iat + seconds;
    const body = `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ ...claims, iat, exp })}`;
    const signature = createHmac("sha256", secret)
      .update(body)
      .digest("base64url");
    return `${body}.${signature}`;
  },
  decode(token: string): unknown {
    return JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString());
  },
};
