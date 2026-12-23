import { decodeJwt, jwtVerify, SignJWT, type JWTPayload } from "jose";

const ALGORITHM = "HS256";

let cached: { secret: string; key: Promise<CryptoKey> } | null = null;

/** Every request verifies a token, so the key is imported once per secret. */
function signingKey(secret: string): Promise<CryptoKey> {
  if (cached?.secret !== secret) {
    const key = crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign", "verify"],
    );
    cached = { secret, key };
  }
  return cached!.key;
}

/** The same header, claims and HS256 signature every older Termix wrote. */
export async function signToken(
  claims: object,
  secret: string,
  options: { expiresInSeconds: number; id?: string },
): Promise<string> {
  const issuedAt = Math.floor(Date.now() / 1000);
  const token = new SignJWT({ ...claims } as JWTPayload)
    .setProtectedHeader({ alg: ALGORITHM, typ: "JWT" })
    .setIssuedAt(issuedAt)
    .setExpirationTime(issuedAt + options.expiresInSeconds);
  if (options.id) token.setJti(options.id);
  return token.sign(await signingKey(secret));
}

/** The claims of a token this server signed. Throws when it is bad or expired. */
export async function verifyToken<T extends object>(
  token: string,
  secret: string,
): Promise<T> {
  const { payload } = await jwtVerify(token, await signingKey(secret), {
    algorithms: [ALGORITHM],
  });
  return payload as T;
}

/** The claims without checking the signature, for a token just signed here. */
export function readToken<T extends object>(token: string): T {
  return decodeJwt(token) as T;
}
