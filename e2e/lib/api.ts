import { baseUrl } from "./env.ts";

/** The dev server and the built preview proxy the API under this path. */
let prefix: string | null = null;

async function apiBase(): Promise<string> {
  if (prefix !== null) return baseUrl + prefix;
  for (const candidate of ["/__termix_api/30001", ""]) {
    const answer = await fetch(
      `${baseUrl}${candidate}/users/setup-required`,
    ).catch(() => null);
    if (answer?.headers.get("content-type")?.includes("json")) {
      prefix = candidate;
      return baseUrl + candidate;
    }
  }
  throw new Error(`No Termix answers on ${baseUrl}`);
}

/** Calls the API as one account. */
export class Api {
  private cookie = "";

  async call<T = Record<string, unknown>>(
    method: string,
    route: string,
    body?: unknown,
  ): Promise<T> {
    const answer = await fetch(`${await apiBase()}${route}`, {
      method,
      headers: {
        "content-type": "application/json",
        origin: baseUrl,
        ...(this.cookie ? { cookie: this.cookie } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await answer.text();
    if (answer.status === 429) {
      const { retryAfter = 5 } = JSON.parse(text) as { retryAfter?: number };
      if (retryAfter < 60) {
        await new Promise((done) => setTimeout(done, (retryAfter + 1) * 1000));
        return this.call(method, route, body);
      }
    }
    if (!answer.ok)
      throw new Error(`${method} ${route}: ${answer.status} ${text}`);
    const cookies = answer.headers.getSetCookie();
    if (cookies.length && route === "/users/login")
      this.cookie = cookies.map((line) => line.split(";")[0]).join("; ");
    return (text ? JSON.parse(text) : null) as T;
  }

  static async login(account: { username: string; password: string }) {
    const api = new Api();
    await api.call("POST", "/users/login", account);
    return api;
  }
}
