/**
 * An outbound request behind the net guard, with a limit on the wait for the
 * answer. Private addresses are refused unless the caller lets them through.
 */

import type { PluginFetch } from "../plugins/sdk/backend.js";

export const outboundRequest: PluginFetch = async (url, init = {}) => {
  const { safeOutboundFetch } = await import("./safe-outbound-fetch.js");
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    Math.max(init.timeoutMs ?? 30_000, 1),
  );
  // The caller's signal keeps working after the headers arrive, so it
  // can stop a streamed body; the timeout only covers the wait for them.
  const onAbort = () => controller.abort();
  if (init.signal?.aborted) controller.abort();
  init.signal?.addEventListener("abort", onAbort, { once: true });
  try {
    return await safeOutboundFetch(
      url,
      {
        method: init.method ?? "GET",
        redirect: init.redirect,
        headers: init.headers,
        body: init.body,
        signal: controller.signal,
      },
      (init.allowPrivateHosts ?? []).map((host) => host.toLowerCase()),
      {
        ...(init.tls?.ca ? { ca: init.tls.ca } : {}),
        ...(init.tls?.rejectUnauthorized === false
          ? { rejectUnauthorized: false }
          : {}),
      },
      init.timeoutMs,
    );
  } finally {
    clearTimeout(timer);
  }
};
