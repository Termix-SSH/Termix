import type { PluginContext } from "@termix-ssh/plugin-sdk/backend";
import {
  createPluginContext,
  createPluginHandle,
  disposePluginHandle,
} from "../../plugins/ctx.js";
import type { FeatureContext } from "../types.js";
import { activate } from "./activate.js";

/**
 * Same shape as the terminal: remote desktop keeps the plugin ctx it had in
 * the sandbox, built here in the main process, with routes, sockets,
 * services and logs going through the built-in feature context.
 */
export async function start(ctx: FeatureContext): Promise<void> {
  const handle = createPluginHandle(ctx.id, { activate: () => undefined });
  ctx.disposables.add(
    () => disposePluginHandle(handle, ctx.id, { runDeactivate: false }),
    "remote desktop plugin context",
  );
  const full = createPluginContext(ctx.manifest, handle);
  const desktopCtx = {
    ...full,
    log: { ...full.log, ...ctx.log },
    http: { ...full.http, router: ctx.http.router },
    ws: { ...full.ws, route: ctx.ws.route, upgrade: ctx.ws.upgrade },
    services: { ...full.services, provide: ctx.services.provide },
    disposables: { ...full.disposables, add: ctx.disposables.add },
  } as unknown as PluginContext;
  await activate(desktopCtx);
}
