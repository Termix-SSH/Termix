/**
 * One ACME order with acme-client. Every request goes through core's outbound
 * guard: only a directory an admin typed may be on a private address.
 */

import { readTextLimited } from "../../utils/read-limited.js";
import { isIP } from "node:net";
import { sealForPlugin, unsealForPlugin } from "../../plugins/plugin-seal.js";
import { publishChallenge } from "../../tls/acme-challenges.js";
import { safeOutboundFetch } from "../../network/safe-outbound-fetch.js";
import type { FeatureContext } from "../types.js";
import { createTxtRecord, type OutboundFetch } from "./cloudflare.js";
import {
  AcmeFailure,
  failureFromNetwork,
  failureFromProblem,
  problemIn,
  type AcmeProblem,
} from "./failure.js";
import { directoryUrlFor, type AcmeSettings } from "./settings.js";
import { getErrorMessage } from "../../utils/error-message.js";

const FEATURE_ID = "acme-ssl";
const ACCOUNT_KEY = "account";
const DNS_WAIT_MS = 30_000;
const TIMEOUT_MS = 30_000;
const MAX_ANSWER = 1024 * 1024;
const NETWORK_TRIES = 3;

type KeyValue = Pick<FeatureContext["kv"], "get" | "set">;

export interface IssuedCertificate {
  certificate: string;
  privateKey: string;
}

export interface IssueDeps {
  kv: KeyValue;
  warn: (message: string) => void;
  fetch?: OutboundFetch;
  dnsWaitMs?: number;
  networkWaitMs?: number;
}

interface RequestConfig {
  url?: string;
  method?: string;
  headers?: unknown;
  data?: unknown;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function plainHeaders(headers: unknown): Record<string, string> {
  const source =
    typeof (headers as { toJSON?: unknown } | null)?.toJSON === "function"
      ? (headers as { toJSON: () => Record<string, unknown> }).toJSON()
      : ((headers ?? {}) as Record<string, unknown>);
  return Object.fromEntries(
    Object.entries(source)
      .filter(([, value]) => ["string", "number"].includes(typeof value))
      .map(([key, value]) => [key, String(value)]),
  );
}

export function retryAfter(
  value: string | null,
  now = Date.now(),
): Date | null {
  if (!value) return null;
  const at = /^\d+$/.test(value.trim())
    ? now + Number(value) * 1000
    : Date.parse(value);
  return Number.isFinite(at) && at > now ? new Date(at) : null;
}

/**
 * What axios inside acme-client sends its requests with. It keeps the last
 * problem the certificate authority reported, because acme-client only hands
 * back the text of one. Its own retries never start: they wait as long as the
 * server asks for, which can be days.
 */
export function createTransport(
  fetch: OutboundFetch,
  privateHosts: readonly string[],
  onProblem: (problem: AcmeProblem) => void,
  waitMs = 2000,
) {
  const send = async (config: RequestConfig) => {
    for (let attempt = 1; ; attempt++) {
      try {
        const response = await fetch(
          String(config.url),
          {
            method: (config.method ?? "get").toUpperCase(),
            headers: plainHeaders(config.headers),
            body:
              config.data == null
                ? undefined
                : typeof config.data === "string"
                  ? config.data
                  : JSON.stringify(config.data),
            signal: AbortSignal.timeout(TIMEOUT_MS),
          },
          privateHosts,
        );
        const text = await readTextLimited(response, MAX_ANSWER);
        if (response.status >= 500) {
          throw new AcmeFailure(
            "directory",
            problemIn(text)?.detail || `HTTP ${response.status}`,
            retryAfter(response.headers.get("retry-after")),
          );
        }
        return { response, text };
      } catch (error) {
        const failure =
          error instanceof AcmeFailure ? error : failureFromNetwork(error);
        if (failure.code !== "directory" || attempt >= NETWORK_TRIES) {
          throw failure;
        }
        await sleep(waitMs * attempt);
      }
    }
  };

  return async (config: RequestConfig) => {
    const { response, text } = await send(config);
    const problem = problemIn(text);
    // A stale nonce is part of the protocol, acme-client asks again.
    if (problem && problem.type !== "badNonce") onProblem(problem);
    if (response.status === 429 || problem?.type === "rateLimited") {
      throw new AcmeFailure(
        "rateLimited",
        problem?.detail || null,
        retryAfter(response.headers.get("retry-after")),
      );
    }

    const result = {
      data: text,
      status: response.status,
      statusText: response.statusText,
      headers: Object.fromEntries(response.headers),
      config,
      request: {},
    };
    if (response.ok) return result;
    // The shape axios throws, so acme-client reads the answer itself.
    throw Object.assign(new Error(`HTTP ${response.status}`), {
      isAxiosError: true,
      config,
      response: result,
    });
  };
}

async function hasProfile(
  send: ReturnType<typeof createTransport>,
  directoryUrl: string,
): Promise<boolean> {
  const { data } = await send({ url: directoryUrl });
  const meta = (JSON.parse(data) as { meta?: { profiles?: object } }).meta;
  return ADDRESS_PROFILE in (meta?.profiles ?? {});
}

interface StoredAccount {
  directoryUrl: string;
  sealedKey: string;
}

/** The account key for this directory, made on first use. */
async function accountKey(
  kv: KeyValue,
  directoryUrl: string,
  create: () => Promise<string>,
): Promise<string> {
  const stored = (await kv.get(ACCOUNT_KEY)) as StoredAccount | null;
  if (stored?.directoryUrl === directoryUrl) {
    const key = await unsealForPlugin(FEATURE_ID, stored.sealedKey);
    if (key) return key;
  }
  const key = await create();
  await kv.set(ACCOUNT_KEY, {
    directoryUrl,
    sealedKey: await sealForPlugin(FEATURE_ID, key),
  } satisfies StoredAccount);
  return key;
}

/** The profile Let's Encrypt gives IP addresses, about six days long. */
const ADDRESS_PROFILE = "shortlived";

/**
 * Runs one order for the domain or IP address. `replaces` is the id of the
 * certificate it takes over from. Throws an AcmeFailure.
 */
export async function issueCertificate(
  settings: AcmeSettings,
  deps: IssueDeps,
  replaces: string | null = null,
): Promise<IssuedCertificate> {
  // Loaded here, so a server that never asks for one never pays for it.
  const acme = await import("acme-client");
  const fetch = deps.fetch ?? safeOutboundFetch;
  const directoryUrl = directoryUrlFor(settings);
  const http = settings.challengeType === "http-01";
  const address = isIP(settings.domain) !== 0;

  let problem: AcmeProblem | null = null;
  const transport = createTransport(
    fetch,
    settings.provider === "custom" ? [new URL(directoryUrl).hostname] : [],
    (found) => {
      problem = found;
    },
    deps.networkWaitMs,
  );
  acme.axios.defaults.adapter = transport as never;

  // No account URL: the CA finds the account by its key, and makes it again
  // if it no longer knows it.
  const client = new acme.Client({
    directoryUrl,
    accountKey: await accountKey(deps.kv, directoryUrl, async () =>
      (await acme.crypto.createPrivateKey()).toString(),
    ),
  });
  // RSA, which is what the nginx ciphers accept. No common name: it is
  // limited to 64 characters and nothing reads it any more.
  const [key, csr] = await acme.crypto.createCsr({
    altNames: [settings.domain],
  });

  const cleanups = new Map<string, () => void | Promise<void>>();
  try {
    // Not left to auto(): with no email it updates a known account with
    // nothing in it, which a strict server refuses.
    await client.createAccount({
      termsOfServiceAgreed: true,
      contact: settings.email ? [`mailto:${settings.email}`] : [],
    });
    const profile =
      address && (await hasProfile(transport, directoryUrl))
        ? ADDRESS_PROFILE
        : undefined;
    // auto() knows no IP addresses, profiles or replaced certificates.
    const createOrder = client.createOrder.bind(client);
    client.createOrder = async () => {
      const order = {
        identifiers: [{ type: address ? "ip" : "dns", value: settings.domain }],
        ...(profile ? { profile } : {}),
      };
      if (replaces) {
        try {
          return await createOrder({ ...order, replaces } as typeof order);
        } catch (error) {
          if (error instanceof AcmeFailure) throw error;
          // Replaced before, or by another account. A plain order still works.
          problem = null;
        }
      }
      return createOrder(order);
    };
    const certificate = await client.auto({
      csr,
      // Asking ourselves first says little: the domain often does not lead
      // back here from the inside.
      skipChallengeVerification: true,
      challengePriority: [http ? "http-01" : "dns-01"],
      challengeCreateFn: async (authz, challenge, keyAuthorization) => {
        if (challenge.type !== (http ? "http-01" : "dns-01")) {
          throw new AcmeFailure(
            "rejected",
            `Only ${challenge.type} is offered for this domain`,
          );
        }
        if (http) {
          cleanups.set(
            challenge.token,
            publishChallenge(challenge.token, keyAuthorization),
          );
          return;
        }
        cleanups.set(
          challenge.token,
          await createTxtRecord(
            settings.cloudflareToken,
            `_acme-challenge.${authz.identifier.value}`,
            keyAuthorization,
            fetch,
          ),
        );
        await sleep(deps.dnsWaitMs ?? DNS_WAIT_MS);
      },
      challengeRemoveFn: async (_authz, challenge) => {
        const cleanup = cleanups.get(challenge.token);
        cleanups.delete(challenge.token);
        try {
          await cleanup?.();
        } catch (error) {
          deps.warn(
            `Could not remove the DNS record of the certificate check: ${getErrorMessage(error)}`,
          );
        }
      },
    });
    return { certificate, privateKey: key.toString() };
  } catch (error) {
    if (error instanceof AcmeFailure) throw error;
    if (problem) throw failureFromProblem(problem, settings.challengeType);
    throw new AcmeFailure(
      "other",
      error instanceof Error ? error.message.slice(0, 500) : null,
    );
  }
}
