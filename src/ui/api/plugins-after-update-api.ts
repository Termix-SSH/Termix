import { rbacApi } from "@/main-axios";
import { announcePluginsChanged } from "./plugins-api";

export type OldPluginStatus = "waiting" | "back" | "off" | "failed" | "retired";

export interface OldPluginEntry {
  id: string;
  name: string;
  status: OldPluginStatus;
  used: boolean;
  group: number;
  version?: string;
  error?: string;
  attempts?: number;
  nextTryAt?: string;
}

export interface AfterUpdateView {
  fromVersion: string | null;
  decidedAt: string;
  builtIn: Array<{ id: string; name: string }>;
  plugins: OldPluginEntry[];
  offlineFile: string | null;
}

/** Null when this server never updated from a version that shipped plugins. */
export async function getAfterUpdate(): Promise<AfterUpdateView | null> {
  const response = await rbacApi.get("/plugins/after-update");
  return response.data?.afterUpdate ?? null;
}

/** Turns on one that stayed off, or tries a failed or waiting one again. */
export async function restoreOldPlugin(
  pluginId: string,
): Promise<OldPluginEntry | null> {
  try {
    const response = await rbacApi.post(
      `/plugins/after-update/${encodeURIComponent(pluginId)}/restore`,
    );
    return response.data?.plugin ?? null;
  } finally {
    announcePluginsChanged();
  }
}

/** Sends the old plugins file. Answers how many packages it holds. */
export async function uploadOldPluginsFile(file: Blob): Promise<number> {
  const response = await rbacApi.post("/plugins/after-update/file", file, {
    headers: { "Content-Type": "application/octet-stream" },
    timeout: 0,
  });
  return Number(response.data?.packages ?? 0);
}
