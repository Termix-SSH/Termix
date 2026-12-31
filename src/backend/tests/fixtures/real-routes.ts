/**
 * Serves routers over the real database from `real-database.ts`. The test
 * mocks the auth manager with `signedInAs`, so a request names its account in
 * a header instead of signing in.
 */
import express, { type Router } from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

type Next = () => void;

/** What `AuthManager` is mocked with. Add what the routes need on top. */
export const signedInAs = (more: Record<string, unknown> = {}) => ({
  AuthManager: {
    getInstance: () => ({
      createAuthMiddleware:
        () =>
        (
          req: { userId?: string; headers: Record<string, unknown> },
          _res: unknown,
          next: Next,
        ) => {
          req.userId = String(req.headers["x-user"]);
          next();
        },
      createDataAccessMiddleware:
        () => (_req: unknown, _res: unknown, next: Next) =>
          next(),
      revokeAllUserSessions: async () => 0,
      ...more,
    }),
  },
});

export interface RouteAnswer {
  status: number;
  // The routes under test answer in many shapes.
  body: Record<string, unknown>;
}

export async function serveRoutes(routers: Record<string, Router>): Promise<{
  call: (
    user: string,
    method: string,
    path: string,
    body?: unknown,
  ) => Promise<RouteAnswer>;
  close: () => Promise<void>;
}> {
  const app = express();
  app.use(express.json());
  for (const [path, router] of Object.entries(routers)) app.use(path, router);
  const server: Server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    call: async (user, method, path, body) => {
      const res = await fetch(base + path, {
        method,
        headers: { "content-type": "application/json", "x-user": user },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return {
        status: res.status,
        body: (await res.json().catch(() => ({}))) as Record<string, unknown>,
      };
    },
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
      }),
  };
}
