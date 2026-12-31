import crypto from "node:crypto";
import {
  LoginMethodError,
  type PluginLoginRequest,
} from "../../plugins/sdk/backend.js";
import {
  CALLBACK_PATH,
  LEGACY_CALLBACK_PATH,
  SAML_ACS_PATH,
} from "./callback-paths.js";
import { getDesktopCallbackUrl } from "./oidc-protocol.js";

/** Ties a web login's state to the browser that started it. */
const BINDING_COOKIE = "tmxp_sso_binding";

/** The express response behind a request, when core passed the real one. */
interface CookieResponse {
  cookie: (name: string, value: string, options: object) => unknown;
  clearCookie: (name: string, options: object) => unknown;
}

function header(request: PluginLoginRequest, name: string): string {
  const value = request.headers[name];
  return typeof (Array.isArray(value) ? value[0] : value) === "string"
    ? String(Array.isArray(value) ? value[0] : value)
    : "";
}

function sha256(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function readCookie(request: PluginLoginRequest, name: string): string {
  for (const part of header(request, "cookie").split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) {
      try {
        return decodeURIComponent(rest.join("="));
      } catch {
        return "";
      }
    }
  }
  return "";
}

function responseOf(request: PluginLoginRequest): CookieResponse | null {
  const res = (request as { res?: Partial<CookieResponse> }).res;
  return typeof res?.cookie === "function" &&
    typeof res.clearCookie === "function"
    ? (res as CookieResponse)
    : null;
}

/**
 * Where a web login returns to: the page's own address when it is this
 * server (a proxy may hide the scheme), otherwise this server's root. Never
 * another site.
 */
export function webReturnTo(referer: string, baseUrl: string): string {
  const base = new URL(baseUrl);
  const root = `${base.origin}${base.pathname.replace(/\/$/, "")}/`;
  if (!referer) return root;
  try {
    const from = new URL(referer);
    if (
      (from.protocol === "https:" || from.protocol === "http:") &&
      from.host === base.host
    ) {
      return `${from.protocol}//${base.host}${base.pathname.replace(/\/$/, "")}/`;
    }
  } catch {
    // fall through to the root
  }
  return root;
}

/** The old callback redirects here, so the cookie always lives on this path. */
function bindingCookiePath(backendCallback: string): string {
  const path = new URL(backendCallback).pathname;
  const suffix =
    [LEGACY_CALLBACK_PATH, SAML_ACS_PATH].find((p) => path.endsWith(p)) ??
    CALLBACK_PATH;
  return `${path.slice(0, -suffix.length)}${CALLBACK_PATH}`;
}

/** Where the login returns to, and whether it finishes in this browser. */
export function loginReturnFor(
  request: PluginLoginRequest,
  baseUrl: string,
): { returnTo: string; sameBrowser: boolean } {
  const { desktopCallbackPort, desktopCallbackState, appCallbackUrl } =
    request.query;
  if (desktopCallbackPort !== undefined && desktopCallbackPort !== "") {
    const url = getDesktopCallbackUrl(
      desktopCallbackPort,
      desktopCallbackState,
    );
    if (!url) {
      throw new LoginMethodError("Invalid desktop callback", 400);
    }
    return { returnTo: url, sameBrowser: false };
  }
  if (typeof appCallbackUrl === "string" && appCallbackUrl) {
    let callbackUrl: URL;
    try {
      callbackUrl = new URL(appCallbackUrl);
    } catch {
      throw new LoginMethodError("Invalid app callback URL", 400);
    }
    if (callbackUrl.protocol !== "termix-mobile:") {
      throw new LoginMethodError("Unsupported app callback URL", 400);
    }
    return { returnTo: callbackUrl.toString(), sameBrowser: false };
  }
  return {
    returnTo: webReturnTo(header(request, "referer"), baseUrl),
    sameBrowser: true,
  };
}

/** Marks this browser as the one that starts a login. Null when it can't. */
export function bindBrowser(
  request: PluginLoginRequest,
  backendCallback: string,
  maxAge: number,
): string | null {
  const response = responseOf(request);
  if (!response) return null;
  const binding = crypto.randomBytes(32).toString("base64url");
  response.cookie(BINDING_COOKIE, binding, {
    httpOnly: true,
    sameSite: "lax",
    secure: backendCallback.startsWith("https:"),
    path: bindingCookiePath(backendCallback),
    maxAge,
  });
  return sha256(binding);
}

/** Whether the browser that came back is the one that started. */
export function isSameBrowser(
  request: PluginLoginRequest,
  pending: { bindingHash: string | null; backendCallback: string },
): boolean {
  if (!pending.bindingHash) return true;
  const binding = readCookie(request, BINDING_COOKIE);
  const given = Buffer.from(binding ? sha256(binding) : "");
  const expected = Buffer.from(pending.bindingHash);
  responseOf(request)?.clearCookie(BINDING_COOKIE, {
    path: bindingCookiePath(pending.backendCallback),
  });
  return (
    given.length === expected.length && crypto.timingSafeEqual(given, expected)
  );
}
