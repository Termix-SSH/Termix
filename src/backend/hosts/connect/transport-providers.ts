/**
 * Other ways to reach a host, provided by plugins through
 * ctx.ssh.transports.provide. A provider claims some hosts by id and hands the
 * pipeline an open stream to them instead of a TCP connection, for example a
 * relay through another Termix server. The first provider that claims a host
 * wins, and nothing else (jump hosts, proxies) is tried for it.
 */

import type { Duplex } from "node:stream";
import type {
  PluginSshTransportHost,
  PluginSshTransportProvider,
} from "../../plugins/sdk/backend.js";
import { withTimeout } from "../../utils/with-timeout.js";

interface Entry {
  pluginId: string;
  provider: PluginSshTransportProvider;
}

const providers = new Map<symbol, Entry>();

export function provideSshTransport(
  pluginId: string,
  provider: PluginSshTransportProvider,
): () => void {
  const key = Symbol(pluginId);
  providers.set(key, { pluginId, provider });
  return () => {
    providers.delete(key);
  };
}

/** Test seam. */
export function clearSshTransports(): void {
  providers.clear();
}

/** A provider that takes longer than this to answer claims counts as no. */
const CLAIM_TIMEOUT_MS = 2000;

async function claimedBy(
  provider: PluginSshTransportProvider,
  host: PluginSshTransportHost,
): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  try {
    const answer = await Promise.race([
      Promise.resolve(provider.claims(host.id, host)),
      new Promise<false>((resolve) => {
        timer = setTimeout(() => resolve(false), CLAIM_TIMEOUT_MS);
      }),
    ]);
    // Only a real true claims the host; a stray value never does.
    return answer === true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

const OPEN_TIMEOUT_MS = 30_000;

/** Opens a stream to the host if a provider claims it, else null. */
export async function openProvidedTransport(
  host: PluginSshTransportHost,
): Promise<Duplex | null> {
  for (const { provider } of providers.values()) {
    if (await claimedBy(provider, host)) return openInTime(provider, host);
  }
  return null;
}

async function openInTime(
  provider: PluginSshTransportProvider,
  host: PluginSshTransportHost,
): Promise<Duplex> {
  let late = false;
  const opening = Promise.resolve(provider.open(host));
  opening.then(
    (stream) => {
      if (!late) return;
      stream.on("error", () => undefined);
      stream.destroy();
    },
    () => undefined,
  );
  return withTimeout(opening, OPEN_TIMEOUT_MS, () => {
    late = true;
    return new Error("The relay did not open a connection in time");
  });
}

/** Whether any plugin provides a way to reach hosts. */
export function hasSshTransports(): boolean {
  return providers.size > 0;
}

/**
 * Checks a host through the provider that claims it: reachable once the host
 * sends its first bytes (an SSH server greets first). A relay can open its
 * end before it reaches the host, so an open stream alone proves nothing.
 * Null when no provider claims the host.
 */
export async function probeProvidedTransport(
  host: PluginSshTransportHost,
  timeoutMs: number,
): Promise<boolean | null> {
  for (const { provider } of providers.values()) {
    if (!(await claimedBy(provider, host))) continue;
    return new Promise<boolean>((resolve) => {
      let stream: Duplex | null = null;
      let settled = false;
      const finish = (reachable: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        stream?.destroy();
        resolve(reachable);
      };
      const timer = setTimeout(() => finish(false), timeoutMs);
      Promise.resolve(provider.open(host)).then(
        (opened) => {
          if (settled) {
            opened.destroy();
            return;
          }
          stream = opened;
          opened.once("data", () => finish(true));
          opened.once("error", () => finish(false));
          opened.once("close", () => finish(false));
          opened.once("end", () => finish(false));
        },
        () => finish(false),
      );
    });
  }
  return null;
}
