import { getBasePath } from "@/lib/base-path";
import { isElectron, localBackendPort } from "@/lib/electron";

/**
 * A sign-in callback to register with an identity provider. The server builds
 * it from the address the terminal connects to: the page origin on the web,
 * the embedded backend in the desktop app.
 */
export function serverCallbackUrl(path: string): string {
  return isElectron()
    ? `http://127.0.0.1:${localBackendPort()}${path}`
    : `${window.location.origin}${getBasePath()}${path}`;
}
