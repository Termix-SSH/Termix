import type { SyncProxyHeader } from "./api";

type ProxySignIn = (
  serverUrl: string,
  title?: string,
) => Promise<{ cookie?: string; cancelled?: boolean; error?: string }>;

/** The desktop app's proxy sign in, on Termix 26.12.0 and newer. */
export function proxySignInBridge(): ProxySignIn | null {
  const api = (window as { electronAPI?: { proxySignIn?: ProxySignIn } })
    .electronAPI;
  return typeof api?.proxySignIn === "function" ? api.proxySignIn : null;
}

/** The headers with the proxy's cookie in place of an older one. */
export function withProxyCookie(
  headers: SyncProxyHeader[],
  cookie: string,
): SyncProxyHeader[] {
  const others = headers.filter(
    (header) => header.name.trim().toLowerCase() !== "cookie",
  );
  return [...others, { name: "Cookie", value: cookie }];
}
