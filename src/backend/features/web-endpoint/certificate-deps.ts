/** Wires the certificate warnings to core. */

import { inArray } from "drizzle-orm";
import { hosts } from "../../database/db/schema.js";
import { probeAllowedHostIds } from "../../hosts/connect-policy.js";
import { personTime } from "../../notify/person-time.js";
import { getAllSettings } from "../../plugins/settings.js";
import { isElectronIpcAvailable } from "../../utils/electron-ipc-bridge.js";
import { manifest as hostStatusManifest } from "../host-status/manifest.js";
import type { FeatureContext } from "../types.js";
import type {
  CertificateWatchDeps,
  WatchedLogin,
  WatchedPage,
} from "./certificate-watch.js";
import { parseWebUiConfig, wayTo } from "./config.js";
import { peerCertificate, serverDial } from "./connect.js";

const DIAL_TIMEOUT_MS = 5000;
const HOSTS_PER_QUERY = 500;

async function hostRows(ctx: FeatureContext, ids: number[]) {
  const db = await ctx.db.client();
  const rows = [];
  for (let at = 0; at < ids.length; at += HOSTS_PER_QUERY) {
    rows.push(
      ...(await db
        .select({
          id: hosts.id,
          name: hosts.name,
          ip: hosts.ip,
          userId: hosts.userId,
          enableSsh: hosts.enableSsh,
        })
        .from(hosts)
        .where(inArray(hosts.id, ids.slice(at, at + HOSTS_PER_QUERY)))),
    );
  }
  return rows;
}

/** The accounts among these that are on. A turned off one gets no alerts. */
async function activeUsers(ids: string[]): Promise<Set<string>> {
  const { createCurrentUserRepository } =
    await import("../../database/repositories/factory.js");
  const users = createCurrentUserRepository();
  const active = new Set<string>();
  for (const id of new Set(ids)) {
    const user = await users.findById(id);
    if (user && !user.disabledAt) active.add(id);
  }
  return active;
}

async function httpsPages(
  ctx: FeatureContext,
  hostIds?: number[],
): Promise<WatchedPage[]> {
  const saved = (await ctx.settings.listHostValues("webUiConfig")).filter(
    (entry) => !hostIds || hostIds.includes(entry.hostId),
  );
  const ids = saved.map((entry) => entry.hostId);
  const settings = await ctx.settings.getAllForHosts(ids);
  const on = ids.filter((id) => settings.get(id)?.enableWebUi === true);
  const rows = new Map((await hostRows(ctx, on)).map((row) => [row.id, row]));
  const active = await activeUsers([...rows.values()].map((row) => row.userId));
  return saved.flatMap(({ hostId, value }) => {
    const host = rows.get(hostId);
    if (!host || !active.has(host.userId)) return [];
    return parseWebUiConfig(value)
      .endpoints.filter((endpoint) => endpoint.scheme === "https")
      .map((endpoint) => ({
        hostId,
        ownerId: host.userId,
        hostName: host.name || host.ip,
        address: host.ip,
        hasSsh: host.enableSsh !== false,
        endpoint,
      }));
  });
}

async function certificateLogins(): Promise<WatchedLogin[]> {
  const { createCurrentCredentialRepository } =
    await import("../../database/repositories/factory.js");
  const rows = await createCurrentCredentialRepository().listWithCertificates();
  const active = await activeUsers(rows.map((row) => row.userId));
  return rows.flatMap((row) =>
    row.authType === "key" && row.certPublicKey && active.has(row.userId)
      ? [
          {
            id: row.id,
            userId: row.userId,
            name: row.name,
            certificate: row.certPublicKey,
          },
        ]
      : [],
  );
}

/** The same rules as opening the page, without ever going over SSH. */
async function serverMayDial(
  ctx: FeatureContext,
  page: WatchedPage,
): Promise<boolean> {
  if (wayTo(page.endpoint, page.hasSsh) === "ssh") return false;
  const allowed =
    isElectronIpcAvailable() ||
    (await ctx.settings.get<boolean>("allowServerTargets")) === true;
  if (!allowed) return false;
  if (!(await ctx.rbac.hasFor(page.ownerId, "use"))) return false;
  return (await probeAllowedHostIds(page.ownerId, [page.hostId])).has(
    page.hostId,
  );
}

export function certificateDeps(ctx: FeatureContext): CertificateWatchDeps {
  return {
    ctx,
    pages: (hostIds) => httpsPages(ctx, hostIds),
    logins: certificateLogins,
    enabled: async () =>
      (await getAllSettings(hostStatusManifest, "admin", null))
        .warnCertificates !== false,
    reachable: (page) => serverMayDial(ctx, page),
    dial: async (page) =>
      peerCertificate(
        await serverDial(page.address, page.endpoint.port),
        page.address,
        DIAL_TIMEOUT_MS,
      ),
    timeFor: personTime,
  };
}
