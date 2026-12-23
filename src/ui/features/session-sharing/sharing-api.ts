import { isElectron } from "@/lib/electron";
import { createPluginApi, pluginApiFor } from "@/lib/plugin-transport";
import type {
  ActiveShare,
  CreatedShare,
  IncomingShare,
  ResolvedShare,
  SharePermission,
  ShareProtocol,
} from "@/types/session-sharing/api";

const FEATURE = "session-sharing";

/**
 * Nobody else can reach the backend inside the desktop app, so there only
 * sessions on the linked server can be shared.
 */
export const sharingOrigin = () => (isElectron() ? "remote" : "local");

const api = () =>
  pluginApiFor(FEATURE, sharingOrigin(), createPluginApi(FEATURE));

export interface NewShare {
  hostId: number;
  sessionId: string;
  protocol: ShareProtocol;
  tabInstanceId?: string;
  shareType: "link" | "user";
  targetUserId?: string;
  permissionLevel: SharePermission;
  expiryHours: number;
  password?: string;
}

export async function createShare(share: NewShare): Promise<CreatedShare> {
  return (await api().post("/create", share)).data;
}

export async function listShares(): Promise<ActiveShare[]> {
  return (await api().get("/active")).data.shares;
}

export const endShare = (id: string) =>
  api().delete(`/${encodeURIComponent(id)}`);

export async function getSharingSettings(): Promise<{
  enabled: boolean;
  url: string | null;
}> {
  return (await api().get("/public-url")).data;
}

export async function listShareUsers(): Promise<
  { id: string; username: string }[]
> {
  return (await api().get("/directory")).data.users;
}

export async function listIncoming(): Promise<IncomingShare[]> {
  return (await api().get("/shared-with-me")).data;
}

/** A share link's token, or a share made for this account. */
export type ShareSource = { link: string } | { shareId: string };

export type Opened =
  | { kind: "ready"; share: ResolvedShare }
  | { kind: "password"; wrong: boolean }
  | { kind: "gone" }
  | { kind: "busy" }
  | { kind: "failed" };

/** Asks the server to let this browser into a shared session. */
export async function openShare(
  source: ShareSource,
  password?: string,
): Promise<Opened> {
  try {
    const { data } =
      "link" in source
        ? await api().post<ResolvedShare | { passwordRequired: true }>(
            `/resolve/${encodeURIComponent(source.link)}`,
            password ? { password } : {},
          )
        : await api().post<ResolvedShare>(
            `/${encodeURIComponent(source.shareId)}/join`,
          );
    return "passwordRequired" in data
      ? { kind: "password", wrong: false }
      : { kind: "ready", share: data };
  } catch (error) {
    const status = (error as { response?: { status?: number } }).response
      ?.status;
    if (status === 403) return { kind: "password", wrong: true };
    if (status === 404) return { kind: "gone" };
    return { kind: status === 429 ? "busy" : "failed" };
  }
}
