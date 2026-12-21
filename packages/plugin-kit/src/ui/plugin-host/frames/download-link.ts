/**
 * Big downloads for plugin frames. The frame names one of its plugin's own
 * GET routes; the shell gets a one use ticket for it and lets the browser
 * download straight from the server, so the save dialog shows at once and the
 * file never sits in memory. The frame keeps its tight sandbox.
 */

import { authApi } from "@/main-axios";
import { frameBaseUrl } from "./frame-connection";

type DownloadWindow = Window & {
  electronAPI?: { downloadUrl?: (url: string) => Promise<boolean> };
};

const MAX_NAME_LENGTH = 200;

function fileName(name: unknown): string {
  if (typeof name !== "string") return "";
  return name
    .replace(/[\\/\u0000-\u001f\u007f]/g, "_")
    .slice(0, MAX_NAME_LENGTH);
}

export function pluginDownloadUrl(
  pluginId: string,
  path: string,
  ticket: string,
): string {
  const join = path.includes("?") ? "&" : "?";
  return `${frameBaseUrl()}/plugin-api/${encodeURIComponent(pluginId)}${path}${join}_download=${encodeURIComponent(ticket)}`;
}

export async function startPluginDownload(
  pluginId: string,
  path: unknown,
  name?: unknown,
): Promise<void> {
  if (typeof path !== "string") throw new Error("Not a download path");
  const response = await authApi.post(
    `/plugins/${encodeURIComponent(pluginId)}/download-tickets`,
    { path },
  );
  const { ticket, path: target } = (response.data ?? {}) as {
    ticket?: unknown;
    path?: unknown;
  };
  if (typeof ticket !== "string" || typeof target !== "string") {
    throw new Error("Download not available");
  }
  const url = pluginDownloadUrl(pluginId, target, ticket);
  const desktop = (window as DownloadWindow).electronAPI?.downloadUrl;
  if (typeof desktop === "function") {
    if (!(await desktop(url))) throw new Error("Download not available");
    return;
  }
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName(name);
  anchor.rel = "noopener";
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}
