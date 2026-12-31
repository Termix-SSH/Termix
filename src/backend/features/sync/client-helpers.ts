/** Request readers and status answers for the desktop's /sync/link routes. */

import type { Request } from "express";
import type {
  PluginSyncHost,
  SyncBasicAuth,
  SyncClientCert,
  SyncLinkInfo,
  SyncProxyHeader,
  SyncRemoteTarget,
} from "../../plugins/sdk/backend.js";
import type { EngineManager } from "./engines.js";
import type { SyncEngine } from "./engine.js";

interface AuthedRequest extends Request {
  userId: string;
}

export function userOf(req: Request): string {
  return (req as AuthedRequest).userId;
}

export function readHeaders(value: unknown): SyncProxyHeader[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter(
      (header): header is SyncProxyHeader =>
        !!header &&
        typeof header.name === "string" &&
        typeof header.value === "string" &&
        /^[A-Za-z0-9-]{1,100}$/.test(header.name.trim()),
    )
    .map((header) => ({ name: header.name.trim(), value: header.value }))
    .slice(0, 20);
}

export function readBasicAuth(value: unknown): SyncBasicAuth | null {
  if (!value || typeof value !== "object") return null;
  const { username, password } = value as Record<string, unknown>;
  if (typeof username !== "string" || !username) return null;
  return {
    username,
    password: typeof password === "string" ? password : "",
  };
}

export function readClientCert(value: unknown): SyncClientCert | null {
  if (!value || typeof value !== "object") return null;
  const { pfx, passphrase, name } = value as Record<string, unknown>;
  if (typeof pfx !== "string" || !pfx) return null;
  return {
    pfx,
    passphrase: typeof passphrase === "string" ? passphrase : "",
    name: typeof name === "string" && name ? name.slice(0, 200) : null,
  };
}

export function createClientHelpers(
  host: PluginSyncHost,
  manager: EngineManager,
) {
  async function readTarget(
    body: Record<string, unknown>,
  ): Promise<SyncRemoteTarget | null> {
    const serverUrl =
      typeof body.serverUrl === "string"
        ? await host.http.normalizeServerUrl(body.serverUrl)
        : null;
    if (!serverUrl) return null;
    return {
      serverUrl,
      customHeaders: readHeaders(body.customHeaders),
      basicAuth: readBasicAuth(body.basicAuth),
      allowInvalidCertificate: body.allowInvalidCertificate === true,
      clientCert: readClientCert(body.clientCert),
    };
  }

  function problemFor(error: unknown) {
    if (!host.http.isRemoteError(error)) {
      return { problem: "unreachable", message: String(error) };
    }
    switch (error.kind) {
      case "tls":
        return { problem: "tls_untrusted", message: error.message };
      case "client_cert":
        return { problem: "client_cert_invalid", message: error.message };
      case "basic_auth":
        return { problem: "basic_auth_required", message: error.message };
      case "proxy":
        return error.status === 404
          ? { problem: "not_termix", message: error.message }
          : { problem: "proxy_login", message: error.message };
      case "signed_out":
      case "server":
        // A server without /sync/v2 (Sync off, or older than 2.9) answers
        // with an error.
        return { problem: "version_mismatch", message: error.message };
      default:
        return { problem: "unreachable", message: error.message };
    }
  }

  /** What the sync panel can show about each entity type. */
  async function describeEntities(
    link: SyncLinkInfo | null,
    engine: SyncEngine,
  ) {
    await host.entities.ensureCore();
    const names = await host.plugins.localNames();
    for (const plugin of await host.plugins.lastRemote()) {
      if (!names.has(plugin.id)) names.set(plugin.id, plugin.name);
    }
    const serverTypes = engine.state.serverTypes;
    // Empty until the first pass since start, so nothing is flagged yet.
    const typesKnown = serverTypes.length > 0;
    const seen = new Set<string>();
    const entries = [
      ...host.entities.list().map((entity) => ({
        type: entity.type,
        owner: entity.owner,
        readOnly: !!entity.readOnly,
      })),
      ...serverTypes,
    ];
    return entries
      .filter((entry) => {
        if (seen.has(entry.type) || entry.type === "accountProfile")
          return false;
        seen.add(entry.type);
        return true;
      })
      .map((entry) => ({
        type: entry.type,
        owner: entry.owner,
        ownerName:
          entry.owner === "core"
            ? null
            : (names.get(entry.owner) ?? entry.owner),
        readOnly: entry.readOnly,
        onServer:
          !typesKnown ||
          serverTypes.some((server) => server.type === entry.type),
        onDevice: !!host.entities.get(entry.type),
        enabled: !link?.disabledTypes.includes(entry.type),
      }));
  }

  async function statusBody(userId: string) {
    const engine = manager.engineFor(userId);
    const link = await host.links.get(userId);
    if (!link) {
      return { linked: false, entities: await describeEntities(null, engine) };
    }
    return {
      linked: true,
      serverUrl: link.serverUrl,
      serverName: link.serverName,
      serverVersion: link.serverVersion,
      account: link.account ?? {
        username: link.remoteUsername ?? undefined,
      },
      status: engine.state.running ? "syncing" : link.status,
      lastError: link.lastError,
      linkedAt: link.linkedAt,
      lastSyncAt: link.lastSyncAt,
      pending: engine.state.pending,
      conflicts: (await host.replica.conflicts.list(link.userId)).length,
      errors:
        engine.state.failedTypes.size +
        (await host.replica.records.listErrors(link.userId)).length,
      firstSyncDone: link.knownTypes.length > 0,
      allowInvalidCertificate: link.allowInvalidCertificate,
      customHeaders: link.customHeaders.map((header) => ({
        name: header.name,
        value: "",
        set: true,
      })),
      basicAuth: link.basicAuth
        ? { username: link.basicAuth.username, password: "", set: true }
        : null,
      clientCert: link.clientCert
        ? { name: link.clientCert.name, pfx: "", passphrase: "", set: true }
        : null,
      entities: await describeEntities(link, engine),
    };
  }

  return { readTarget, problemFor, describeEntities, statusBody };
}
