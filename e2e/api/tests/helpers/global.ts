// Finds or starts the server, and makes the account the tests use.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { TestProject } from "vitest/node";
import {
  createWorkspace,
  startServer,
} from "../../../../scripts/authz/lib/server.mjs";
import { admin, givenUrl } from "./env.ts";

declare module "vitest" {
  interface ProvidedContext {
    base: string;
    /** The server's process, when it runs on this machine. */
    pid: number | null;
    adminToken: string;
    userToken: string;
    otherToken: string;
    user: { id: string; username: string; password: string };
  }
}

/** The dev server proxies the API under this path. */
const DEV_PREFIX = "/__termix_api/30001";

export async function startOwn(env: Record<string, string> = {}) {
  const space = createWorkspace();
  const plugins = path.join(space.workDir, "plugins");
  fs.mkdirSync(plugins);
  const server = await startServer({
    coreDir: path.resolve(import.meta.dirname, "../../../.."),
    pluginsDir: plugins,
    workDir: space.workDir,
    log: undefined,
    env: { ENABLE_TELEMETRY: "false", ...env },
  });
  // Stands in for the desktop app's main process, which says yes to all.
  if (env.ELECTRON_EMBEDDED)
    server.child.on("message", (message: { type?: string; id?: string }) => {
      if (message?.type === "backend-request")
        server.child.send({
          type: "backend-response",
          id: message.id,
          ok: true,
          result: { success: true },
        });
    });
  return {
    url: server.base,
    workDir: space.workDir,
    logFile: server.logFile,
    stop: async () => {
      await server.stop();
      if (process.env.E2E_KEEP_LOG)
        fs.copyFileSync(server.logFile, process.env.E2E_KEEP_LOG);
      space.cleanup();
    },
  };
}

function listeningPid(url: string): number | null {
  const { hostname, port } = new URL(url);
  if (!["localhost", "127.0.0.1"].includes(hostname)) return null;
  try {
    const line = execFileSync("ss", ["-ltnpH", `sport = :${port}`], {
      encoding: "utf8",
    });
    return Number(/pid=(\d+)/.exec(line)?.[1]) || null;
  } catch {
    return null;
  }
}

async function request(
  base: string,
  method: string,
  route: string,
  body?: unknown,
  token?: string,
): Promise<{ json: any; token: string }> {
  const response = await fetch(base + route, {
    method,
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  // A real server limits logins, and the suite may run twice in a row.
  if (response.status === 429) {
    const { retryAfter } = (await response.json()) as { retryAfter?: number };
    if (!retryAfter || retryAfter > 120)
      throw new Error(`${route} is rate limited for ${retryAfter}s`);
    await new Promise((resolve) => setTimeout(resolve, retryAfter * 1000));
    return request(base, method, route, body, token);
  }
  const text = await response.text();
  if (!response.ok)
    throw new Error(`${method} ${route}: ${response.status} ${text}`);
  const cookie = response.headers
    .getSetCookie()
    .find((line) => line.startsWith("jwt="));
  return {
    json: text ? JSON.parse(text) : null,
    token: cookie?.slice(4).split(";")[0] ?? "",
  };
}

async function apiBase(url: string): Promise<string> {
  for (const candidate of ["", DEV_PREFIX]) {
    const answer = await fetch(`${url}${candidate}/users/setup-required`).catch(
      () => null,
    );
    if (answer?.headers.get("content-type")?.includes("json"))
      return url + candidate;
  }
  throw new Error(`No Termix answers on ${url}`);
}

export default async function setup({ provide }: TestProject) {
  const own = givenUrl ? null : await startOwn();
  try {
    const base = await apiBase(givenUrl ?? own!.url);
    if (own) await request(base, "POST", "/users/create", admin);
    const { token: adminToken } = await request(
      base,
      "POST",
      "/users/login",
      admin,
    );
    const add = async (name: string) => {
      const account = {
        username: `e2e-api-${name}-${Date.now().toString(36)}`,
        password: "E2e-Passw0rd!api",
      };
      await request(base, "POST", "/users/admin-create", account, adminToken);
      const { token } = await request(base, "POST", "/users/login", account);
      return { account, token };
    };
    const { account, token } = await add("user");
    const other = await add("other");
    const me = await request(base, "GET", "/users/me", undefined, token);

    provide("base", base);
    provide("pid", listeningPid(base));
    provide("adminToken", adminToken);
    provide("userToken", token);
    provide("otherToken", other.token);
    provide("user", { id: me.json.userId, ...account });

    return async () => {
      if (own) return own.stop();
      for (const { username } of [account, other.account])
        await request(
          base,
          "DELETE",
          "/users/delete-user",
          { username },
          adminToken,
        );
      await request(base, "POST", "/users/logout", {}, adminToken);
    };
  } catch (error) {
    await own?.stop();
    throw error;
  }
}
