// Parses the PAC-style proxy string returned by Electron's
// session.defaultSession.resolveProxy(url) into a proxy URI undici's
// ProxyAgent accepts (http:// or https://), or null for direct connections.

const MAX_URL_LENGTH = 4096;

/** @param {unknown} value */
function validateProxyTargetUrl(value) {
  if (
    typeof value !== "string" ||
    !value ||
    value.length > MAX_URL_LENGTH ||
    /[\r\n\0]/.test(value)
  ) {
    throw new Error("Bad proxy target URL");
  }
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error("Bad proxy target URL");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Bad proxy target URL");
  }
  return parsed.toString();
}

/** @param {unknown} pacString */
function parseResolvedProxy(pacString) {
  if (typeof pacString !== "string" || !pacString.trim()) return null;
  for (const rawEntry of pacString.split(";")) {
    const entry = rawEntry.trim();
    if (!entry) continue;
    const parts = entry.split(/\s+/);
    const scheme = parts[0].toUpperCase();
    if (scheme === "DIRECT") return null;
    const authority = parts[1];
    if (!authority || parts.length !== 2) continue;

    let protocol = null;
    if (scheme === "PROXY" || scheme === "HTTP") {
      protocol = "http:";
    } else if (scheme === "HTTPS") {
      protocol = "https:";
    } else if (scheme === "SOCKS" || scheme === "SOCKS5") {
      // The backend reaches these through its own SOCKS client.
      protocol = "socks5:";
    } else if (scheme === "SOCKS4") {
      protocol = "socks4:";
    } else {
      continue;
    }

    try {
      // A socks URL has no origin, so the host is put back by hand.
      const candidate = new URL(`http://${authority}`);
      if (candidate.hostname) return `${protocol}//${candidate.host}`;
    } catch {
      continue;
    }
  }
  return null;
}

module.exports = {
  validateProxyTargetUrl,
  parseResolvedProxy,
};
