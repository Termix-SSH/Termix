/**
 * Every installed plugin as the server sees it: saved state, loader state,
 * its process and recent errors. Errors are masked.
 */
import type { PluginRecord } from "../database/repositories/plugin-repository.js";
import { redactText } from "../logging/logger.js";
import type { LoadedPlugin } from "../plugins/loaded.js";
import type { SandboxStatus } from "../plugins/sandbox/supervisor.js";
import { hasDiagnosticsSection } from "./sections.js";

interface PluginDiagnostics {
  id: string;
  version: string;
  source: string | null;
  enabled: string | null;
  loader: string | null;
  sandboxed: boolean | null;
  signedTier: string | null;
  lastError: string | null;
  recentErrors: number;
  capabilities: string[];
  engine: Record<string, string>;
  process: {
    state: string;
    crashes: number;
    rssMb: number | null;
    readyMs: number | null;
    keepOnReason: string | null;
  } | null;
  section: boolean;
}

function clean(text: string | null | undefined): string | null {
  return text ? redactText(text).slice(0, 2000) : null;
}

/** What a plugin asks for. The saved manifest counts when it isn't loaded. */
function readManifest(
  record: PluginRecord | undefined,
  loaded: LoadedPlugin | undefined,
): Pick<PluginDiagnostics, "capabilities" | "engine"> {
  let capabilities: string[] = loaded?.manifest.capabilities ?? [];
  const engine: Record<string, string> = {};
  try {
    const manifest = JSON.parse(record?.manifestJson ?? "null") as {
      capabilities?: unknown;
      engine?: Record<string, unknown>;
    } | null;
    if (!loaded && Array.isArray(manifest?.capabilities)) {
      capabilities = manifest.capabilities.filter(
        (c): c is string => typeof c === "string",
      );
    }
    for (const [key, value] of Object.entries(manifest?.engine ?? {})) {
      if (typeof value === "string") engine[key] = value;
    }
  } catch {
    // An unreadable manifest has nothing to show.
  }
  return { capabilities: [...capabilities].sort(), engine };
}

function describeProcess(
  proc: SandboxStatus | undefined,
): PluginDiagnostics["process"] {
  if (!proc) return null;
  return {
    state: proc.state,
    crashes: proc.crashes,
    rssMb: proc.rssMb,
    readyMs: proc.readyMs ?? null,
    keepOnReason: proc.keepOnReason,
  };
}

function describePlugin(
  id: string,
  record: PluginRecord | undefined,
  loaded: LoadedPlugin | undefined,
  proc: SandboxStatus | undefined,
): PluginDiagnostics {
  return {
    id,
    version: loaded?.manifest.version ?? record?.version ?? "unknown",
    source: loaded?.source ?? record?.source ?? null,
    enabled: record?.state ?? null,
    loader: loaded?.state ?? null,
    sandboxed: loaded?.sandboxed ?? null,
    signedTier: loaded?.signedTier ?? null,
    lastError: clean(loaded?.lastError ?? record?.lastError),
    recentErrors: loaded?.errorTimestamps.length ?? 0,
    ...readManifest(record, loaded),
    process: describeProcess(proc),
    section: hasDiagnosticsSection(id),
  };
}

export async function describePlugins(): Promise<{
  plugins: PluginDiagnostics[];
  skipped: { id: string; version: string | null; error: string }[];
}> {
  const { createCurrentPluginRepository } =
    await import("../database/repositories/factory.js");
  const { getPluginRuntime } = await import("../plugins/runtime.js");
  const { getSandboxSupervisor } =
    await import("../plugins/sandbox/supervisor.js");

  const records = await createCurrentPluginRepository().listAll();
  const { loader } = getPluginRuntime();
  const live = new Map(loader.list().map((plugin) => [plugin.id, plugin]));
  let statuses: SandboxStatus[] = [];
  try {
    statuses = getSandboxSupervisor().status();
  } catch {
    statuses = [];
  }
  const processes = new Map(statuses.map((s) => [s.pluginId, s]));
  const { isRetiredLookRecord } = await import("../plugins/install-checks.js");
  // Old layout and theme plugins are refused at load and never run, so a
  // saved error from them is not a problem worth reporting.
  const retired = (record: (typeof records)[number]): boolean => {
    try {
      return isRetiredLookRecord(record.id, JSON.parse(record.manifestJson));
    } catch {
      return false;
    }
  };
  const ids = new Set([
    ...records.filter((r) => live.has(r.id) || !retired(r)).map((r) => r.id),
    ...live.keys(),
  ]);

  const plugins = [...ids].sort().map((id) =>
    describePlugin(
      id,
      records.find((r) => r.id === id),
      live.get(id),
      processes.get(id),
    ),
  );

  const skipped = loader
    .skipped()
    .filter((entry) => !entry.layouts?.length && !entry.themes?.length)
    .map((entry) => ({
      id: entry.id,
      version: entry.version,
      error: clean(entry.error) ?? "",
    }));

  return { plugins, skipped };
}
