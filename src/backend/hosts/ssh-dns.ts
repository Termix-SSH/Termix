import dns from "dns/promises";
import net from "net";
import type { HostIpFamily } from "./ssh-options.js";

const SSH_DNS_RETRY_DELAYS_MS = [250, 750, 1500];

type Lookup = typeof dns.lookup;
type Sleep = (ms: number) => Promise<void>;

const sleep: Sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function isRetriableDnsError(error: unknown): boolean {
  const err = error as { code?: unknown; message?: unknown };
  return (
    err.code === "EAI_AGAIN" ||
    (typeof err.message === "string" && err.message.includes("EAI_AGAIN"))
  );
}

/** Hosts are saved as typed, so an IPv6 address may sit in brackets. */
export function stripIpv6Brackets(host: string): string {
  return (host ?? "").replace(/^\[|\]$/g, "").trim();
}

export function shouldResolveBeforeSshConnect(host: string): boolean {
  const normalized = stripIpv6Brackets(host);
  if (!normalized) return false;
  return net.isIP(normalized) === 0;
}

type LookupResult = { address: string; family: number };

function noAddress(): Error {
  return Object.assign(new Error("No address found"), { code: "ENOTFOUND" });
}

// IPv4 first by default: a name that also has an AAAA record often points at a
// v6 address sshd is not bound to. A host can pick another order or one family
// only.
export function orderSshAddresses(
  result: LookupResult | LookupResult[],
  family: HostIpFamily = "prefer-ipv4",
): string[] {
  const list = Array.isArray(result) ? result : [result];
  const want = family === "ipv6" || family === "prefer-ipv6" ? 6 : 4;
  const wanted = list.filter((entry) => entry.family === want);
  const only = family === "ipv4" || family === "ipv6";
  const others = only ? [] : list.filter((entry) => entry.family !== want);
  const addresses = [...wanted, ...others].map((entry) => entry.address);
  if (addresses.length === 0) throw noAddress();
  return [...new Set(addresses)];
}

export async function resolveHostForSshConnect(
  host: string,
  family?: HostIpFamily,
  lookup: Lookup = dns.lookup,
  retryDelaysMs = SSH_DNS_RETRY_DELAYS_MS,
  wait: Sleep = sleep,
): Promise<{ addresses: string[]; attempts: number }> {
  const normalized = stripIpv6Brackets(host);
  if (!shouldResolveBeforeSshConnect(normalized)) {
    return { addresses: [normalized || host], attempts: 0 };
  }

  for (let attempt = 0; ; attempt += 1) {
    try {
      const found = await lookup(normalized, { all: true });
      return {
        addresses: orderSshAddresses(found, family),
        attempts: attempt + 1,
      };
    } catch (error) {
      if (!isRetriableDnsError(error) || attempt >= retryDelaysMs.length) {
        throw error;
      }
      await wait(retryDelaysMs[attempt]);
    }
  }
}
