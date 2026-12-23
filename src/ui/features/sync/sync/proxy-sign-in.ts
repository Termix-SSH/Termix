import type { SyncProxyHeader } from "./api";
import type { DesktopBridge } from "@/types/desktop-bridge";
import { desktopBridge } from "@/lib/desktop-bridge";

/** The desktop app's proxy sign in, null in a browser. */
export function proxySignInBridge(): DesktopBridge["proxySignIn"] | null {
  return desktopBridge()?.proxySignIn ?? null;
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
