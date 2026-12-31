/** Runs the feature the way core does, and an HTTP collector to send to. */

import http from "node:http";
import type { AddressInfo } from "node:net";
import express, { type Router } from "express";
import type { PluginNotification } from "../../../plugins/sdk/backend.js";
import { createPluginHandle } from "../../../plugins/ctx.js";
import { type PluginHandle } from "../../../plugins/loaded.js";
import { validateSettingsSave } from "../../../plugins/settings.js";
import { createFeatureContext } from "../../../features/context.js";
import { manifest } from "../../../features/audit-tools/manifest.js";
import { start } from "../../../features/audit-tools/index.js";
import type { FeatureContext } from "../../../features/types.js";
import { runAsActor } from "../../../plugins/actor.js";

export interface Running {
  url: string;
  ctx: FeatureContext;
  notifications: PluginNotification[];
  save: (values: Record<string, unknown>) => Promise<Record<string, string>>;
  request: (
    method: string,
    path: string,
    options?: { user?: string; body?: unknown },
  ) => Promise<Response>;
  stop: () => Promise<void>;
}

export async function startAuditTools(): Promise<Running> {
  const handle: PluginHandle = createPluginHandle(manifest.id, {
    activate: () => undefined,
  });
  const notifications: PluginNotification[] = [];
  let router: Router | null = null;
  const ctx: FeatureContext = {
    ...createFeatureContext(manifest, handle),
    http: { router: () => (router = express.Router()) },
    notify: {
      send: async (notification) => {
        notifications.push(notification);
        return { recipients: 1, delivered: 1, failures: [] };
      },
      serve: () => undefined,
    },
  };
  await start(ctx);

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const user = req.header("x-test-user") ?? "";
    (req as express.Request & { userId?: string }).userId = user;
    runAsActor(user, "request", () => next());
  });
  app.use((req, res, next) => router!(req, res, next));
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    url,
    ctx,
    notifications,
    // What the settings route does with a save.
    async save(values) {
      const errors = await validateSettingsSave(
        manifest.id,
        "admin",
        null,
        values,
      );
      if (Object.keys(errors).length > 0) return errors;
      for (const [key, value] of Object.entries(values)) {
        await ctx.settings.set(key, value);
      }
      return {};
    },
    request: (method, path, { user = "admin", body } = {}) =>
      fetch(`${url}${path}`, {
        method,
        headers: {
          "x-test-user": user,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    async stop() {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await handle.bag.disposeAll();
    },
  };
}

export interface Collector {
  url: string;
  entries: Array<Record<string, unknown>>;
  requests: Array<{ body: string; authorization?: string; type?: string }>;
  /** Answers with this status. 0 never answers. */
  status: number;
  close: () => Promise<void>;
}

export async function startCollector(port = 0): Promise<Collector> {
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      collector.requests.push({
        body,
        authorization: req.headers.authorization,
        type: req.headers["content-type"],
      });
      if (collector.status === 0) return;
      if (collector.status < 300) collector.entries.push(JSON.parse(body));
      res.writeHead(collector.status, { Location: "http://127.0.0.1:9/" });
      res.end();
    });
  });
  await new Promise<void>((resolve) =>
    server.listen(port, "127.0.0.1", resolve),
  );
  const collector: Collector = {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/in`,
    entries: [],
    requests: [],
    status: 204,
    async close() {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
  return collector;
}
