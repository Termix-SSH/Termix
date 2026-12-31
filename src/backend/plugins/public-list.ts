import { createCurrentPluginRepository } from "../database/repositories/factory.js";
import { getPluginRuntime } from "./runtime.js";
import { describePluginFrontend } from "./assets.js";
import type { PluginManifest } from "@termix-ssh/plugin-sdk/manifest";

type GuestManifest = {
  contributes?: {
    guest?: boolean;
    guestViews?: string[];
    tabs?: unknown[];
    panels?: unknown[];
    actionSlots?: unknown[];
    uses?: unknown[];
  };
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
};

/** Enabled plugins that anonymous guest pages may load, without admin data. */
export async function listGuestPlugins(): Promise<
  Array<Record<string, unknown>>
> {
  const records = await createCurrentPluginRepository().listAll();
  const { loader } = getPluginRuntime();
  const guests = records.flatMap((record) => {
    if (record.state !== "enabled") return [];
    try {
      const manifest = JSON.parse(record.manifestJson) as GuestManifest;
      return manifest?.contributes?.guest === true
        ? [{ record, manifest }]
        : [];
    } catch {
      return [];
    }
  });
  // Only guest plugins load on a guest page, so a dependency that is not
  // one would block the plugin there for nothing.
  const guestIds = new Set(guests.map(({ record }) => record.id));
  const onlyGuests = (deps: Record<string, string> = {}) =>
    Object.fromEntries(Object.entries(deps).filter(([id]) => guestIds.has(id)));
  return guests.map(({ record, manifest }) => {
    const loaded = loader.get(record.id);
    return {
      id: record.id,
      name: record.name,
      // Not before login: it tells a scanner which known bugs apply.
      version: "",
      enabled: true,
      state: loaded?.state ?? record.state,
      // The tab, panel and slot ids a guest page may register, which the
      // browser checks against the manifest. A guest view draws another
      // plugin's part through a slot, like a shared terminal or desktop.
      contributes: {
        guest: true,
        guestViews: manifest.contributes?.guestViews ?? [],
        tabs: manifest.contributes?.tabs ?? [],
        panels: manifest.contributes?.panels ?? [],
        actionSlots: manifest.contributes?.actionSlots ?? [],
        uses: manifest.contributes?.uses ?? [],
      },
      dependencies: onlyGuests(manifest.dependencies),
      optionalDependencies: onlyGuests(manifest.optionalDependencies),
      ...describePluginFrontend(loaded),
    };
  });
}

/** Enabled plugins with login or second-factor UI, without admin data. */
export async function listPreLoginPlugins(): Promise<
  Array<Record<string, unknown>>
> {
  const records = await createCurrentPluginRepository().listAll();
  const { loader } = getPluginRuntime();
  return records.flatMap((record) => {
    if (record.state !== "enabled") return [];
    const loaded = loader.get(record.id);
    if (loaded?.state !== "active") return [];
    let manifest: PluginManifest;
    try {
      manifest = JSON.parse(record.manifestJson) as PluginManifest;
    } catch {
      return [];
    }
    const auth = manifest?.contributes?.auth;
    const loginMethods = auth?.loginMethods ?? [];
    const secondFactors = auth?.secondFactors ?? [];
    if (loginMethods.length === 0 && secondFactors.length === 0) return [];
    return [
      {
        id: record.id,
        name: record.name,
        version: "",
        enabled: true,
        state: loaded.state,
        contributes: { auth: { loginMethods, secondFactors } },
        dependencies: manifest.dependencies ?? {},
        optionalDependencies: manifest.optionalDependencies ?? {},
        ...describePluginFrontend(loaded),
      },
    ];
  });
}
