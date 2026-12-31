import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { sql } from "drizzle-orm";
import { hosts, users } from "../../database/db/schema.js";
import { listInstalledPlugins } from "../../plugins/ctx-plugins.js";
import { isBuiltInFeatureId } from "../list.js";
import type { FeatureContext } from "../types.js";
import { envOverride } from "./config.js";
import { usageProperty, type UsageCounts, type UsageStore } from "./usage.js";

interface TelemetrySettings {
  enabled: boolean;
  includePlatform: boolean;
  includeFeatureUsage: boolean;
  includePlugins: boolean;
  instanceId: string;
}

interface TelemetryPayload {
  event: "instance_heartbeat";
  distinct_id: string;
  properties: Record<string, unknown>;
}

type Env = Record<string, string | undefined>;

export async function readSettings(
  ctx: FeatureContext,
): Promise<TelemetrySettings> {
  const all = await ctx.settings.getAll("admin");
  return {
    enabled: all.enabled !== false,
    includePlatform: all.includePlatform !== false,
    includeFeatureUsage: all.includeFeatureUsage !== false,
    includePlugins: all.includePlugins !== false,
    instanceId: typeof all.instanceId === "string" ? all.instanceId : "",
  };
}

/** The env variable decides when set, the admin switch otherwise. */
export function isEnabled(settings: TelemetrySettings, env?: Env): boolean {
  return envOverride(env) ?? settings.enabled;
}

/**
 * Made on first use rather than on activate, so the boot copy of a 2.8
 * instance id is never shadowed by a new one.
 */
async function ensureInstanceId(ctx: FeatureContext): Promise<string> {
  const existing = await ctx.settings.get<string>("instanceId");
  if (existing) return existing;
  const id = randomUUID();
  await ctx.settings.set("instanceId", id);
  return id;
}

/** Where Termix runs. */
export function detectDeployment(
  env: Env = process.env,
  exists: (file: string) => boolean = existsSync,
): "desktop" | "docker" | "server" {
  if (env.ELECTRON_EMBEDDED === "true") return "desktop";
  if (exists("/.dockerenv")) return "docker";
  return "server";
}

async function countRows(ctx: FeatureContext): Promise<{
  userCount: number;
  hostCount: number;
}> {
  const db = ctx.db.client();
  const count = async (table: typeof users | typeof hosts) => {
    const rows = await db.select({ count: sql<number>`count(*)` }).from(table);
    return Number(rows[0]?.count ?? 0);
  };
  const [userCount, hostCount] = await Promise.all([
    count(users),
    count(hosts),
  ]);
  return { userCount, hostCount };
}

/** Usage count names for a built-in feature opened in the browser. */
const FEATURE_PREFIX = "feature.";

interface BuiltPayload {
  payload: TelemetryPayload;
  /** The counts the payload carries, to subtract once it is sent. */
  usage: UsageCounts;
}

export async function buildPayload(
  ctx: FeatureContext,
  usage: UsageStore,
  env: Env = process.env,
): Promise<BuiltPayload> {
  const settings = await readSettings(ctx);
  const distinctId = await ensureInstanceId(ctx);
  const { userCount, hostCount } = await countRows(ctx);

  const properties: Record<string, unknown> = {
    version: env.VERSION || "unknown",
    user_count: userCount,
    host_count: hostCount,
    // PostHog looks up no place for the address and makes no person profile.
    $geoip_disable: true,
    $process_person_profile: false,
  };

  if (settings.includePlatform) {
    properties.os = process.platform;
    properties.arch = process.arch;
    properties.node_version = process.versions.node;
    properties.db_dialect = ctx.db.dialect;
    properties.deployment = detectDeployment(env);
  }

  let carried: UsageCounts = {};
  if (settings.includeFeatureUsage) {
    carried = await usage.read();
    for (const [name, count] of Object.entries(carried)) {
      properties[usageProperty(name)] = count;
    }
    properties.features_opened = Object.keys(carried)
      .filter((name) => name.startsWith(FEATURE_PREFIX))
      .map((name) => name.slice(FEATURE_PREFIX.length))
      .sort();
  }

  if (settings.includePlugins) {
    // Built-in features are always on, so only real plugins are listed.
    const running = (await listInstalledPlugins())
      .filter(
        (plugin) => plugin.state === "active" && !isBuiltInFeatureId(plugin.id),
      )
      .sort((a, b) => a.id.localeCompare(b.id));
    properties.plugins_enabled = running.map((plugin) => plugin.id);
    // The registry counts active installs and version adoption from this.
    properties.plugin_versions = running.map(
      (plugin) => `${plugin.id}@${plugin.version}`,
    );
    properties.plugin_count = running.length;
  }

  return {
    payload: {
      event: "instance_heartbeat",
      distinct_id: distinctId,
      properties,
    },
    usage: carried,
  };
}
