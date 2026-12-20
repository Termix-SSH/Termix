import i18n from "i18next";
import { getBackendUrl } from "@/api/client";
import { featureStrings, setPluginLocaleResolver } from "@/i18n/i18n";

interface LoginPluginSummary {
  id: string;
  builtIn?: boolean;
}

async function listLoginPlugins(): Promise<LoginPluginSummary[]> {
  try {
    const response = await fetch(
      getBackendUrl("/plugin-api/core/plugins/public-manifest"),
    );
    if (!response.ok) return [];
    const body = (await response.json()) as unknown;
    return Array.isArray(body) ? (body as LoginPluginSummary[]) : [];
  } catch {
    return [];
  }
}

/**
 * Gets the login screen's strings and any plugin login screens ready.
 * Built-in features need no code here, only their strings. The plugin
 * runtime loads only when a plugin from outside core draws part of the
 * login, so a normal login page never pulls in the app.
 */
export async function startLoginPlugins(
  options: { retryFailed?: boolean } = {},
): Promise<void> {
  const list = await listLoginPlugins();
  const builtIn = new Set(list.filter((p) => p.builtIn).map((p) => p.id));
  const others = list.some((p) => !p.builtIn);
  if (others) {
    const loader = await import("@/plugin-host/loader");
    await loader.startPreLoginPlugins({ ...options, builtIns: builtIn });
  } else if (builtIn.size > 0) {
    setPluginLocaleResolver((namespace, _language, file) =>
      builtIn.has(namespace)
        ? featureStrings(namespace, file)
        : Promise.resolve(null),
    );
  }
  if (builtIn.size === 0) return;
  await Promise.resolve(i18n.reloadResources?.(undefined, [...builtIn])).catch(
    () => {},
  );
}
