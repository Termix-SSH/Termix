import type { PluginContext } from "@termix-ssh/plugin-sdk/backend";
import {
  createPluginContext,
  createPluginHandle,
  disposePluginHandle,
} from "../plugins/ctx.js";
import type { FeatureContext } from "./types.js";

/**
 * The plugin ctx a moved feature had in the sandbox, built in the main
 * process. Routes, sockets, services and logs go through the built-in
 * feature context, so they are core routes with no grant or error budget.
 */
export function pluginContextFor(ctx: FeatureContext): PluginContext {
  const handle = createPluginHandle(ctx.id, { activate: () => undefined });
  ctx.disposables.add(
    () => disposePluginHandle(handle, ctx.id, { runDeactivate: false }),
    `${ctx.id} plugin context`,
  );
  const full = createPluginContext(ctx.manifest, handle);
  return {
    ...full,
    log: { ...full.log, ...ctx.log },
    http: { ...full.http, router: ctx.http.router },
    ws: { ...full.ws, route: ctx.ws.route, upgrade: ctx.ws.upgrade },
    services: { ...full.services, provide: ctx.services.provide },
    disposables: { ...full.disposables, add: ctx.disposables.add },
  } as unknown as PluginContext;
}
