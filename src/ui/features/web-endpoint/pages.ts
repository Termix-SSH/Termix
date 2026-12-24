import type { PluginHostRecord, ShellApi } from "@/app-api";
import {
  MAX_WEB_ENDPOINT_LABEL_LENGTH,
  normalizePath,
  parseWebUiConfig,
  type WebEndpoint,
} from "../../../backend/features/web-endpoint/config";
import { createId } from "@/lib/create-id";

export const PLUGIN_ID = "web-endpoint";
export const TAB_TYPE = "web-endpoint";

/** A running tunnel shown as a page, as the Tunnels screen asks for it. */
export interface TunnelPage {
  name: string;
  label: string;
  scheme: "http" | "https";
  port: number;
}

export function tunnelEndpoint(page: TunnelPage): WebEndpoint {
  return {
    id: `tunnel:${page.name}`,
    label: page.label,
    scheme: page.scheme,
    port: page.port,
    path: "/",
    access: "termix",
    render: "embedded",
  };
}

export function openTunnelPage(
  host: PluginHostRecord,
  page: TunnelPage,
  shell: Pick<ShellApi, "openTab">,
): void {
  shell.openTab(host, TAB_TYPE, {
    label: page.label,
    data: { tunnel: page },
  });
}

/** A host's saved pages, none while they are off for it. */
export function pagesOf(
  host: Pick<PluginHostRecord, "pluginSettings">,
): WebEndpoint[] {
  const settings = host.pluginSettings?.[PLUGIN_ID];
  if (settings?.enableWebUi !== true) return [];
  return parseWebUiConfig(settings.webUiConfig).endpoints;
}

export function openPage(
  host: PluginHostRecord,
  page: WebEndpoint,
  shell: Pick<ShellApi, "openTab">,
): void {
  shell.openTab(host, TAB_TYPE, {
    label: page.label,
    data: { endpointId: page.id },
  });
}

/** Opens the only page, or a tab that lists them. */
export function openPages(
  host: PluginHostRecord,
  shell: Pick<ShellApi, "openTab">,
): void {
  const pages = pagesOf(host);
  if (pages.length === 1) openPage(host, pages[0], shell);
  else shell.openTab(host, TAB_TYPE);
}

/** How a page is reached, as the host form shows it. */
export type PageRoute = "auto" | "ssh" | "server" | "browser";

export function routeOf(page: WebEndpoint): PageRoute {
  if (page.access === "direct") return "browser";
  if (page.access === "tunnel" || page.termixRoute === "tunnel") return "ssh";
  return page.termixRoute === "direct" ? "server" : "auto";
}

export function withRoute(page: WebEndpoint, route: PageRoute): WebEndpoint {
  const next: WebEndpoint = { ...page, access: "termix" };
  delete next.termixRoute;
  if (route === "browser") next.access = "direct";
  else if (route === "ssh") next.termixRoute = "tunnel";
  else if (route === "server") next.termixRoute = "direct";
  return next;
}

export function newPage(label: string): WebEndpoint {
  return {
    id: createId(),
    label: label.slice(0, MAX_WEB_ENDPOINT_LABEL_LENGTH),
    scheme: "https",
    port: 443,
    path: "/",
    access: "termix",
    render: "embedded",
  };
}

export type PageErrors = Partial<Record<"label" | "port" | "path", string>>;

/**
 * What is wrong with each page, as text keys. The server leaves out a page it
 * can't use, so the form has to say it first.
 */
export function pageErrors(pages: readonly WebEndpoint[]): PageErrors[] {
  const seen = new Set<string>();
  return pages.map((page) => {
    const errors: PageErrors = {};
    const name = (page.label ?? "").trim().toLowerCase();
    if (!name) errors.label = "form.nameRequired";
    else if (seen.has(name)) errors.label = "form.nameTaken";
    seen.add(name);
    if (!Number.isInteger(page.port) || page.port < 1 || page.port > 65535) {
      errors.port = "form.portRange";
    }
    if (normalizePath(page.path) === null) errors.path = "form.pathInvalid";
    return errors;
  });
}

/** The pages in the host form, broken ones included while they are edited. */
export function formPages(settings: unknown): WebEndpoint[] {
  const config = (settings as { webUiConfig?: unknown } | undefined)
    ?.webUiConfig;
  const list = (config as { endpoints?: unknown } | null | undefined)
    ?.endpoints;
  return Array.isArray(list)
    ? (list as WebEndpoint[])
    : parseWebUiConfig(config).endpoints;
}

/** Whether the host form has a page that could not be saved. */
export function hasPageErrors(settings: unknown): boolean {
  if ((settings as { enableWebUi?: unknown })?.enableWebUi !== true) {
    return false;
  }
  return pageErrors(formPages(settings)).some(
    (errors) => Object.keys(errors).length > 0,
  );
}
