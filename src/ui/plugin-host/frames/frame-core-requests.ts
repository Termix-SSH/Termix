import type { FrameConnection } from "@/plugin-host/frames/frame-connection-types";
import { summaryOf, invokableBy, recentlyUsed } from "./frame-grants";
import { addNetwork } from "@/diagnostics/store";
import { redactUrl } from "@/diagnostics/redact";
import { authApi } from "@/api/client";
import { getSlotContributions } from "@/registry/action-registry";
import { listExtensions } from "@/registry/extension-registry";
import { getPluginComponent } from "../component-registry";
import {
  checkCoreRequest,
  frameHeaders,
  scopeCoreResponse,
} from "./frame-policy";
import {
  cachedCoreRead,
  copyCoreResponse,
  isCacheableCoreRead,
  type CachedCoreResponse,
} from "@/api/core-read-cache";

export async function coreRequest(
  connection: FrameConnection,
  request: unknown,
) {
  const { pluginId } = connection;
  const input = (request ?? {}) as {
    method?: unknown;
    path?: unknown;
    headers?: unknown;
    body?: unknown;
  };
  const method = String(input.method ?? "GET").toUpperCase();
  const capabilities = summaryOf(pluginId)?.capabilities ?? [];
  const asked = checkCoreRequest(
    pluginId,
    method,
    String(input.path ?? ""),
    invokableBy(pluginId),
    capabilities,
  );
  // Some writes only follow a click or key in the frame.
  const check: typeof asked =
    asked.ok && asked.userAction && !recentlyUsed(connection)
      ? { ok: false, reason: `${method} ${asked.path} with no user action` }
      : asked;
  if (!check.ok) {
    addNetwork({
      via: "frame",
      source: pluginId,
      method,
      url: redactUrl(String(input.path ?? "")),
      status: 403,
      ms: 0,
      error: "Refused by the frame policy",
    });
    if (import.meta.env.DEV) {
      console.warn(
        `[frame-policy] refused ${pluginId}: ${(check as { reason: string }).reason}`,
      );
    }
    return {
      status: 403,
      headers: { "content-type": "application/json" },
      body: new TextEncoder().encode(
        JSON.stringify({ error: "Not available to plugin views" }),
      ).buffer,
    };
  }
  const headers = frameHeaders(
    (input.headers ?? {}) as Record<string, unknown>,
  );
  const body =
    input.body instanceof ArrayBuffer && method !== "GET" && method !== "HEAD"
      ? input.body
      : undefined;
  const url = `${check.path}${check.query}`;
  const load = async (): Promise<CachedCoreResponse> => {
    const response = await authApi.request({
      method,
      url,
      headers,
      data: body,
      responseType: "arraybuffer",
      validateStatus: () => true,
      transformRequest: [(data: unknown) => data],
    });
    return {
      status: response.status,
      type: String(response.headers["content-type"] ?? ""),
      body: response.data as ArrayBuffer,
    };
  };
  const response = isCacheableCoreRead(method, check.path)
    ? copyCoreResponse(await cachedCoreRead(url, load))
    : await load();
  let out = response.body;
  const type = response.type;
  if (type.includes("json") && out.byteLength > 0 && response.status < 300) {
    try {
      const parsed = JSON.parse(new TextDecoder().decode(out)) as unknown;
      out = new TextEncoder().encode(
        JSON.stringify(scopeCoreResponse(pluginId, check.path, parsed)),
      ).buffer as ArrayBuffer;
    } catch {
      // Not JSON after all; pass it on as it is.
    }
  }
  return {
    status: response.status,
    headers: type ? { "content-type": type } : {},
    body: out,
  };
}

/**
 * Dev builds only: a frame read another plugin's slot, component or
 * extension point, which it can't see. Logs it when someone filled it.
 */
export function logEmptyRead(pluginId: string, kind: unknown, id: unknown) {
  if (typeof id !== "string") return;
  let from: string[] = [];
  if (kind === "slot") {
    from = getSlotContributions(id)
      .filter((entry) => entry.kind === "component")
      .map((entry) => entry.pluginId ?? entry.actionId);
  } else if (kind === "extension") {
    from = listExtensions(id).map((entry) => entry.pluginId ?? entry.id);
  } else if (kind === "component") {
    from = getPluginComponent(id) ? [id.split(".")[0]] : [];
  } else {
    return;
  }
  from = [...new Set(from)].filter((owner) => owner !== pluginId);
  if (from.length === 0) return;
  console.warn(
    `[frame-read] ${pluginId} read ${kind} ${id}, empty in its frame, filled by ${from.join(", ")}`,
  );
}
