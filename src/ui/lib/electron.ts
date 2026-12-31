import { desktopBridge } from "./desktop-bridge";

export function isElectron(): boolean {
  if (typeof window === "undefined") return false;

  return window.IS_ELECTRON === true || !!desktopBridge();
}

const DEFAULT_LOCAL_BACKEND_PORT = 30001;

/**
 * The port of the desktop app's embedded backend. It moves off 30001 when
 * another program holds that port.
 */
export function localBackendPort(): number {
  const port = desktopBridge()?.backendPort;
  return typeof port === "number" &&
    Number.isInteger(port) &&
    port > 0 &&
    port < 65536
    ? port
    : DEFAULT_LOCAL_BACKEND_PORT;
}
