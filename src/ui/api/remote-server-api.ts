import axios, {
  type AxiosInstance,
  type InternalAxiosRequestConfig,
} from "axios";
import { ApiError } from "@/api/client";
import { getLinkedSession } from "@/api/linked-server";

// hostApi always points at the embedded local backend. When a host's
// connection origin resolves to "remote" (see api/connection-origin.ts), the
// backend that holds that host's live session is the connected remote server
// instead, so calls for that host must follow it there.
//
// These instances look up the linked server and its session on every
// request, so linking or unlinking needs no reload.

export function createRemoteOriginApiInstance(path: string): AxiosInstance {
  const instance = axios.create({
    headers: { "Content-Type": "application/json" },
    timeout: 30000,
  });

  instance.interceptors.request.use(
    async (config: InternalAxiosRequestConfig) => {
      const linked = await getLinkedSession();
      // Nothing is linked, so fail here instead of asking a made up address.
      if (!linked) {
        throw new ApiError(
          "No server configured. Please configure a Termix server first.",
          0,
          "NO_SERVER_CONFIGURED",
        );
      }
      config.baseURL = `${linked.serverUrl}${path}`;

      config.headers.set("X-Electron-App", "true");
      config.headers.set("Authorization", `Bearer ${linked.token}`);
      return config;
    },
  );

  return instance;
}

let remoteCoreApi: AxiosInstance | null = null;

/** The linked server's core routes, unprefixed. */
export function getRemoteCoreApi(): AxiosInstance {
  if (!remoteCoreApi) {
    remoteCoreApi = createRemoteOriginApiInstance("");
  }
  return remoteCoreApi;
}

/**
 * Hosts shared with a linked account arrive through sync as read-only local
 * copies that already carry the auth the owner shared, so a connection needs
 * nothing extra. Kept for plugins that still call it.
 */
export async function hydrateLocalSharedHostAuth<T>(host: T): Promise<T> {
  return host;
}

/** The linked server's core API, or null when this desktop is not linked. */
export async function getConnectedRemoteApi(): Promise<AxiosInstance | null> {
  return (await getLinkedSession()) ? getRemoteCoreApi() : null;
}

/**
 * A sandboxed plugin frame has no linked session to ask with, so the frame
 * runtime has the shell look the id up.
 */
const frameRemoteHostId: ((syncId: string) => Promise<unknown>) | null = null;

/** The linked server's own id for a host, found by its sync id. */
export async function resolveRemoteHostId(
  syncId: string | null | undefined,
): Promise<number | null> {
  if (!syncId) return null;
  if (frameRemoteHostId) {
    const id = await frameRemoteHostId(syncId);
    return typeof id === "number" ? id : null;
  }
  const api = await getConnectedRemoteApi();
  if (!api) return null;
  try {
    const response = await api.get(
      `/sync/v2/hosts/${encodeURIComponent(syncId)}`,
    );
    return typeof response.data?.id === "number" ? response.data.id : null;
  } catch {
    return null;
  }
}
