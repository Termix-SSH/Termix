import type { IncomingHttpHeaders } from "node:http";
import type { Wasm } from "../../wasm.js";
import { Status } from "../../../protocol.js";
import { GatewayError } from "./packets.js";

/** Rounds one login may take. NTLM needs three, Kerberos two. */
const MAX_ROUNDS = 8;
const MAX_TOKEN = 64 * 1024;

export interface GatewayAccount {
  username: string;
  domain: string;
  password: string;
}

/** What a gateway answered to one request on a connection. */
export interface Answer {
  status: number;
  headers: IncomingHttpHeaders;
  /** Every WWW-Authenticate header as it came. */
  challenges: string[];
}

export interface LoginOptions {
  account: GatewayAccount;
  /** The name the gateway's certificate and Kerberos ticket are for. */
  gateway: string;
  clientName: string;
  kdcUrl: string;
  /** Ties the login to this TLS connection, so it can't be relayed. */
  channelBinding: Buffer;
  wasm: Pick<Wasm, "GatewayAuth">;
  network: (protocol: number, url: string, data: Uint8Array) => Uint8Array;
  log: (message: string, meta?: Record<string, unknown>) => void;
}

/** One WWW-Authenticate header can hold several challenges. */
export function splitChallenges(headers: string[]): string[] {
  return headers.flatMap((header) =>
    (header.match(/(?:"(?:\\.|[^"\\])*"|[^",])+/g) ?? [])
      .map((part) => part.trim())
      .filter(Boolean),
  );
}

/** The token after a scheme, "" for a bare one and null when it isn't there. */
export function challengeFor(
  challenges: string[],
  scheme: string,
): string | null {
  let found: string | null = null;
  for (const challenge of challenges) {
    const [name, rest = ""] = challenge.split(/\s+(.*)/s);
    if (name.toLowerCase() === scheme.toLowerCase())
      found = rest || found || "";
  }
  return found;
}

function wrongLogin(): GatewayError {
  return new GatewayError(
    "The RD Gateway refused the login. Check the gateway user name and password",
    Status.CLIENT_UNAUTHORIZED,
  );
}

/**
 * Sends the request until the gateway stops asking for a login. Every round
 * must go over the same connection, since NTLM signs in the connection.
 */
export async function logIn<T extends Answer>(
  request: (authorization: string | null) => Promise<T>,
  options: LoginOptions,
): Promise<T> {
  let answer = await request(null);
  if (answer.status !== 401) return answer;

  const offered = splitChallenges(answer.challenges);
  for (const scheme of ["Negotiate", "NTLM"] as const) {
    if (challengeFor(offered, scheme) === null) continue;
    let auth: InstanceType<Wasm["GatewayAuth"]> | null = null;
    try {
      let token: Uint8Array;
      try {
        auth = new options.wasm.GatewayAuth(
          JSON.stringify({
            ...options.account,
            target: `HTTP/${options.gateway}`,
            clientName: options.clientName,
            kdcUrl: options.kdcUrl,
            channelBinding: [...options.channelBinding],
          }),
          scheme === "Negotiate",
          options.network,
        );
        token = auth.step(new Uint8Array());
      } catch (error) {
        options.log("RD Gateway login failed to start", {
          scheme,
          error: String(error),
        });
        continue;
      }
      for (let round = 0; round < MAX_ROUNDS; round++) {
        answer = await request(
          `${scheme} ${Buffer.from(token).toString("base64")}`,
        );
        if (answer.status !== 401) return answer;
        const reply = challengeFor(splitChallenges(answer.challenges), scheme);
        if (!reply || auth.complete) throw wrongLogin();
        if (reply.length > MAX_TOKEN)
          throw new GatewayError(
            "The RD Gateway sent a login token that is too long",
          );
        try {
          token = auth.step(Buffer.from(reply, "base64"));
        } catch (error) {
          options.log("RD Gateway login failed", {
            scheme,
            error: String(error),
          });
          throw wrongLogin();
        }
        if (!token.length) throw wrongLogin();
      }
      throw wrongLogin();
    } finally {
      auth?.free();
    }
  }

  if (challengeFor(offered, "Basic") !== null) {
    const { username, domain, password } = options.account;
    const user =
      domain && !/[\\@]/.test(username) ? `${domain}\\${username}` : username;
    answer = await request(
      `Basic ${Buffer.from(`${user}:${password}`).toString("base64")}`,
    );
    if (answer.status !== 401) return answer;
    throw wrongLogin();
  }
  if (offered.some((c) => /^(Negotiate|NTLM)\b/i.test(c))) throw wrongLogin();
  throw new GatewayError(
    "The RD Gateway wants a kind of login Termix doesn't have. NTLM, Kerberos and Basic work",
    Status.CLIENT_UNAUTHORIZED,
  );
}
