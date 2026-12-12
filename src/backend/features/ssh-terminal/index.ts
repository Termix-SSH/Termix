import type { PluginContext } from "@termix-ssh/plugin-sdk/backend";
import {
  createPluginContext,
  createPluginHandle,
  disposePluginHandle,
} from "../../plugins/ctx.js";
import type { FeatureContext } from "../types.js";
import { activate } from "./activate.js";

/**
 * The terminal still uses the full plugin ctx it had in the sandbox (ssh,
 * hosts, operations, schedule, ...), built here in the main process. Routes,
 * sockets, services and logs go through the built-in feature context, so
 * they are core routes with no grant or error budget.
 */
export async function start(ctx: FeatureContext): Promise<void> {
  const handle = createPluginHandle(ctx.id, { activate: () => undefined });
  ctx.disposables.add(
    () => disposePluginHandle(handle, ctx.id, { runDeactivate: false }),
    "terminal plugin context",
  );
  const full = createPluginContext(ctx.manifest, handle);
  const terminalCtx = {
    ...full,
    log: { ...full.log, ...ctx.log },
    http: { ...full.http, router: ctx.http.router },
    ws: { ...full.ws, route: ctx.ws.route },
    services: { ...full.services, provide: ctx.services.provide },
    disposables: { ...full.disposables, add: ctx.disposables.add },
  } as unknown as PluginContext;
  await activate(terminalCtx);
}
