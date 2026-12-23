/**
 * Whether a request goes to this app's own backend on loopback.
 * @param {string} url
 * @param {number} port
 */
function isLocalBackendUrl(url, port) {
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === "http:" &&
      (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost") &&
      parsed.port === String(port)
    );
  } catch {
    return false;
  }
}

/**
 * A plugin download link the shell made: the local backend, a plugin route
 * and a one use ticket. Nothing else may start a download from the renderer.
 * @param {unknown} url
 * @param {number} port
 */
function isPluginDownloadUrl(url, port) {
  if (typeof url !== "string" || !isLocalBackendUrl(url, port)) return false;
  const parsed = new URL(url);
  return (
    /^\/plugin-api\/[a-z0-9][a-z0-9-]{0,63}\//.test(parsed.pathname) &&
    !!parsed.searchParams.get("_download") &&
    !parsed.username &&
    !parsed.password
  );
}

module.exports = { isLocalBackendUrl, isPluginDownloadUrl };
