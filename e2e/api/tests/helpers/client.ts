import { inject } from "vitest";
import { record } from "./documented.ts";

export interface Answer {
  status: number;
  /** The parsed body, whatever shape the route gives it. */
  json: any;
  text: string;
  headers: Headers;
  bytes: Buffer;
}

export interface Request {
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined>;
  headers?: Record<string, string>;
}

const PHONE = { "user-agent": "Termix-Mobile/Android" };
const DESKTOP = { "x-electron-app": "true" };

export function base(): string {
  return inject("base");
}

/** One signed in app. The paths are the ones it sends to a 2.9+ server. */
export class Client {
  constructor(
    public token: string | null,
    private readonly identity: Record<string, string> = PHONE,
    /** Another server than the one under test. */
    private readonly at = base(),
  ) {}

  /** The same login, the way the desktop app asks its linked server. */
  desktop(): Client {
    return new Client(this.token, DESKTOP, this.at);
  }

  async call(
    method: string,
    path: string,
    request: Request = {},
  ): Promise<Answer> {
    const url = new URL(this.at + path);
    for (const [key, value] of Object.entries(request.query ?? {}))
      if (value !== undefined) url.searchParams.append(key, String(value));
    const raw =
      request.body instanceof Uint8Array || request.body instanceof FormData;
    const response = await fetch(url, {
      method,
      headers: {
        accept: "application/json",
        ...this.identity,
        ...(this.token ? { authorization: `Bearer ${this.token}` } : {}),
        ...(request.body !== undefined && !raw
          ? { "content-type": "application/json" }
          : {}),
        ...request.headers,
      },
      body:
        request.body === undefined
          ? undefined
          : raw
            ? (request.body as BodyInit)
            : JSON.stringify(request.body),
      signal: AbortSignal.timeout(55_000),
    });
    const bytes = Buffer.from(await response.arrayBuffer());
    const text = bytes.toString("utf8");
    let json: any = null;
    if (response.headers.get("content-type")?.includes("json"))
      json = text ? JSON.parse(text) : null;
    record(method, new URL(response.url).pathname, response.status, this.at);
    return {
      status: response.status,
      json,
      text,
      headers: response.headers,
      bytes,
    };
  }

  /** Calls, and expects this status. The body says why when it differs. */
  async want(
    status: number,
    method: string,
    path: string,
    request: Request = {},
  ): Promise<Answer> {
    const answer = await this.call(method, path, request);
    if (answer.status !== status)
      throw new Error(
        `${method} ${path} gave ${answer.status}, not ${status}: ${answer.text.slice(0, 400)}`,
      );
    return answer;
  }

  get = async (path: string, query?: Request["query"]) =>
    (await this.want(200, "GET", path, { query })).json;
  post = async (path: string, body: unknown = {}) =>
    (await this.want(200, "POST", path, { body })).json;
  put = async (path: string, body: unknown = {}) =>
    (await this.want(200, "PUT", path, { body })).json;
  patch = async (path: string, body: unknown = {}) =>
    (await this.want(200, "PATCH", path, { body })).json;
  delete = async (path: string, body?: unknown) =>
    (await this.want(200, "DELETE", path, { body })).json;
}

export const anonymous = () => new Client(null);

/** Reads the session token the way the phone app does. */
export function sessionToken(answer: Answer): string | null {
  if (typeof answer.json?.token === "string" && answer.json.token)
    return answer.json.token;
  for (const cookie of answer.headers.getSetCookie())
    if (cookie.startsWith("jwt=")) return cookie.slice(4).split(";")[0];
  return null;
}

export async function signIn(
  username: string,
  password: string,
): Promise<Client> {
  const answer = await anonymous().want(200, "POST", "/users/login", {
    body: { username, password, rememberMe: true },
  });
  const token = sessionToken(answer);
  if (!token) throw new Error(`login as ${username} gave no session`);
  return new Client(token);
}

export const admin = () => new Client(inject("adminToken"));
export const user = () => new Client(inject("userToken"));
/** Someone else, with no rights to what `user` has. */
export const other = () => new Client(inject("otherToken"));
export const userInfo = () => inject("user");

let count = 0;
/** A name no other run on this server uses. */
export function unique(label: string): string {
  return `e2e-${label}-${process.pid.toString(36)}${Date.now().toString(36)}${count++}`;
}
