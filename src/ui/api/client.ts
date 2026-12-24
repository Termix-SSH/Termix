import { getErrorMessage } from "@/lib/error-message.js";
import axios, {
  AxiosError,
  type AxiosInstance,
  type AxiosResponse,
  type InternalAxiosRequestConfig,
} from "axios";
import { getBasePath } from "@/lib/base-path";
import { markSessionEnded } from "@/auth/session";
import { isElectron, localBackendPort } from "@/lib/electron";
import { clearTermixSessionStorage } from "@/lib/session-storage";
import { apiLogger, authLogger, type LogContext } from "@/lib/frontend-logger";
import { dbHealthMonitor } from "@/lib/db-health-monitor";
import { getDeviceId } from "@/lib/device-id";
import { APP_CHALLENGE_HEADER, pendingAppChallenge } from "@/lib/app-return";
import {
  clearCoreReadCache,
  noteCoreRequest,
} from "@/plugin-host/frames/core-read-cache";

import type { EmbeddedFrameWindow } from "@/lib/embedded-frame";
import { desktopBridge } from "@/lib/desktop-bridge";

export { isElectron };

export const TRUST_TOKEN_KEY = "termixTrustToken";

const SERVICE_LOGGERS = {
  HOST: apiLogger,
  AUTH: authLogger,
  RBAC: apiLogger,
};

/** Kept by the desktop app too, for when it starts with an empty browser. */
const DESKTOP_SETTINGS = ["rightClickCopyPaste", "copyOnSelect"];

async function restoreDesktopSettings(): Promise<void> {
  const bridge = desktopBridge();
  if (!isElectron() || !bridge?.getSetting) return;
  try {
    for (const key of DESKTOP_SETTINGS) {
      const value = await bridge.getSetting(key);
      if (typeof value === "string" && !localStorage.getItem(key))
        localStorage.setItem(key, value);
    }
  } catch (error) {
    console.error("[Electron] Failed to load settings:", error);
  }
}
void restoreDesktopSettings();

/** A small preference: a cookie in a browser, a setting in the desktop app. */
export function setCookie(name: string, value: string, days = 7): void {
  if (!isElectron()) {
    const expires = new Date(Date.now() + days * 864e5).toUTCString();
    document.cookie = `${name}=${encodeURIComponent(value)}; expires=${expires}; path=/`;
    return;
  }
  // The login is never a preference.
  if (name === "jwt") return;
  localStorage.setItem(name, value);
  desktopBridge()
    ?.setSetting?.(name, value)
    .catch((err: Error) => {
      console.error(`[Electron] Failed to persist setting ${name}:`, err);
    });
}

export function getCookie(name: string): string | undefined {
  if (isElectron())
    return name === "jwt" ? undefined : localStorage.getItem(name) || undefined;
  const parts = `; ${document.cookie}`.split(`; ${name}=`);
  const value = parts.length === 2 ? parts[1].split(";")[0] : "";
  return value ? decodeURIComponent(value) : undefined;
}

let userWasAuthenticated = false;
let latestAuthSuccessAt = 0;
let authInvalidationHandled = false;

export function markUserAuthenticated(): void {
  if (!userWasAuthenticated) clearCoreReadCache();
  userWasAuthenticated = true;
  authInvalidationHandled = false;
  latestAuthSuccessAt = performance.now();
}

/** Clears what the client holds for a login, after a logout. */
export function forgetClientAuth(): void {
  clearClientAuthState();
  userWasAuthenticated = false;
  authInvalidationHandled = false;
}

function clearClientAuthState(): void {
  clearCoreReadCache();
  clearTermixSessionStorage();
  try {
    localStorage.removeItem("jwt");
    localStorage.removeItem("termix_auth");
  } catch {
    // localStorage may be unavailable in restricted contexts.
  }

  if (isElectron()) {
    desktopBridge()
      ?.clearSessionCookies?.()
      .catch(() => {});
  } else {
    const isSecure = window.location.protocol === "https:";
    document.cookie = isSecure
      ? "jwt=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/; Secure; SameSite=Lax"
      : "jwt=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/; SameSite=Lax";
  }
}

/** What the phone app's web view calls itself. */
function mobileUserAgent(): string | null {
  if (!(window as EmbeddedFrameWindow).ReactNativeWebView) return null;
  const agent = navigator.userAgent;
  const platform = agent.includes("Android")
    ? "Android"
    : /iPhone|iPad|iOS/.test(agent)
      ? "iOS"
      : "Unknown";
  return `Termix-Mobile/${platform}`;
}

function setRequestHeaders(
  config: InternalAxiosRequestConfig,
  service: keyof typeof SERVICE_LOGGERS,
): void {
  const { headers } = config;
  // A sign in the mobile app asked for: logins answer with a code for it.
  const appChallenge = service === "AUTH" && pendingAppChallenge();
  if (appChallenge) headers.set(APP_CHALLENGE_HEADER, appChallenge);

  const deviceId = getDeviceId();
  if (deviceId) headers.set("X-Termix-Device-ID", deviceId);

  if (isElectron()) {
    headers.set("X-Electron-App", "true");
    const jwt = localStorage.getItem("jwt");
    if (jwt) headers.set("Authorization", `Bearer ${jwt}`);
    // The desktop app has no cookies with the server, so it carries the
    // remember-this-device token itself, and only to login.
    const trustToken = localStorage.getItem(TRUST_TOKEN_KEY);
    if (trustToken && isLoginRequestUrl(config.url))
      headers.set("X-Termix-Trust-Token", trustToken);
  }

  const agent = mobileUserAgent();
  if (agent) headers.set("User-Agent", agent);
}

/** What the log lines of one request share. */
function requestContext(config: AxiosRequestConfigExtended | undefined) {
  const method = config?.method?.toUpperCase() || "UNKNOWN";
  const path = config?.url || "UNKNOWN";
  const url = config ? `${config.baseURL}${path}` : path;
  return { requestId: config?.requestId, method, url };
}

/** Whether a 401 says the login itself ended, not that this call needs one. */
function isEndedLogin(data: { code?: string; error?: string } | undefined) {
  return (
    data?.code === "SESSION_EXPIRED" ||
    data?.code === "SESSION_NOT_FOUND" ||
    data?.code === "AUTH_REQUIRED" ||
    data?.error === "Invalid token" ||
    data?.error === "Authentication required" ||
    (data?.error === "Missing authentication token" && userWasAuthenticated)
  );
}

/** Signs out once when the login ended. */
function handleEndedLogin(startedAt: number): void {
  // Refused before the last sign in, so it says nothing about this login.
  if (startedAt > 0 && startedAt < latestAuthSuccessAt) return;
  if (!authInvalidationHandled) {
    authInvalidationHandled = true;
    clearClientAuthState();
    console.warn("Session expired - please log in again");
    markSessionEnded();
    window.dispatchEvent(new Event("termix:logout"));
    dbHealthMonitor.reportSessionExpired();
  }
  userWasAuthenticated = false;
}

function createApiInstance(
  baseURL: string,
  service: keyof typeof SERVICE_LOGGERS,
): AxiosInstance {
  const instance = axios.create({
    baseURL,
    headers: { "Content-Type": "application/json" },
    timeout: 30000,
    withCredentials: true,
  });
  const logger = SERVICE_LOGGERS[service];
  const isDevMode = process.env.NODE_ENV === "development";

  instance.interceptors.request.use((config: AxiosRequestConfigExtended) => {
    noteCoreRequest(config.method);
    config.startTime = performance.now();
    config.requestId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;
    if (isDevMode) {
      const context = requestContext(config);
      logger.requestStart(context.method, context.url, {
        ...context,
        operation: "request_start",
      });
    }
    setRequestHeaders(config, service);
    return config;
  });

  instance.interceptors.response.use(
    (response: AxiosResponse) => {
      noteCoreRequest(response.config.method);
      const config = response.config as AxiosRequestConfigExtended;
      const now = performance.now();
      const responseTime = Math.round(now - (config.startTime || now));
      const context: LogContext = {
        ...requestContext(config),
        status: response.status,
        statusText: response.statusText,
        responseTime,
        operation: "request_success",
      };
      if (isDevMode) {
        logger.requestSuccess(
          context.method!,
          context.url!,
          response.status,
          responseTime,
          context,
        );
      }
      if (responseTime > 3000 && !config.__longPoll) {
        logger.warn(`🐌 Slow request: ${responseTime}ms`, context);
      }
      dbHealthMonitor.reportDatabaseSuccess();
      return response;
    },
    (error: AxiosErrorExtended) => {
      noteCoreRequest(error.config?.method);
      const data = error.response?.data as
        { error?: string; code?: string } | undefined;
      const status = error.response?.status;
      // A caller can mark a request as a silent retry (see progressive /status
      // retry) so we don't spam error logs / health events on each attempt.
      const isSilentRetry = !!error.config?.__silentRetry;

      if (isDevMode && !isSilentRetry) {
        const { startTime } = error.config ?? {};
        const responseTime = startTime
          ? Math.round(performance.now() - startTime)
          : undefined;
        const message = data?.error || error.message || "Unknown error";
        const { method, url, requestId } = requestContext(error.config);
        const context: LogContext = {
          requestId,
          status,
          responseTime,
          errorCode: data?.code || error.code,
          errorMessage: message,
          operation: "request_error",
        };
        if (status === 401) logger.authError(method, url, context);
        else if (!status) logger.networkError(method, url, message, context);
        else
          logger.requestError(
            method,
            url,
            status,
            message,
            responseTime,
            context,
          );
      }

      if (status === 401) {
        if (isEndedLogin(data)) handleEndedLogin(error.config?.startTime ?? 0);
      } else if (!isSilentRetry) {
        dbHealthMonitor.reportDatabaseError(error);
      }
      return Promise.reject(error);
    },
  );

  return instance;
}

function isDev(): boolean {
  if (isElectron()) {
    return false;
  }

  // Any address: Vite moves port when 5173 is taken, and tailscale serve or
  // a tunnel puts the dev server on another one.
  return process.env.NODE_ENV === "development";
}

export interface AxiosRequestConfigExtended extends InternalAxiosRequestConfig {
  startTime?: number;
  requestId?: string;
  __silentRetry?: boolean;
  /** The server holds the answer back, so it is not a slow request. */
  __longPoll?: boolean;
}

interface AxiosErrorExtended extends AxiosError {
  config?: AxiosRequestConfigExtended;
}

/** The backend's port, named in the dev server's proxy paths. */
const BACKEND_PORT = 30001;

/** A URL on the main backend, resolved for web, dev proxy and Electron. */
export function getBackendUrl(path: string): string {
  if (isElectron()) {
    // The desktop app always talks to its embedded backend. The server it
    // may be linked to is reached through createRemoteOriginApiInstance.
    return `http://localhost:${localBackendPort()}${path}`;
  }
  if (!isDev()) return getBasePath() + path;
  const host = import.meta.env.VITE_API_HOST;
  if (!host) return `/__termix_api/${BACKEND_PORT}${path}`;
  return window.location.protocol === "https:"
    ? `https://${host}:8443${path}`
    : `http://${host}:${BACKEND_PORT}${path}`;
}

// hostApi below always points at the embedded local backend. When a host's
// connection origin resolves to "remote" (see src/ui/lib/connection-origin.ts),
// the backend that holds that host's live session is the connected remote
// server instead, so calls for that host must follow it there.
//
// These instances look up the linked server and its session on every
// request, so linking or unlinking needs no reload.

export function createRemoteOriginApiInstance(path: string): AxiosInstance {
  const instance = axios.create({
    headers: { "Content-Type": "application/json" },
    timeout: 30000,
  });

  instance.interceptors.request.use(
    async (config: InternalAxiosRequestConfig) => {
      const { getLinkedSession } = await import("@/lib/linked-server");
      const linked = await getLinkedSession();
      // Nothing is linked, so fail here instead of asking a made up address.
      if (!linked) {
        throw new ApiError(
          "No server configured. Please configure a Termix server first.",
          0,
          "NO_SERVER_CONFIGURED",
        );
      }
      config.baseURL = `${linked.serverUrl}${path}`;

      config.headers.set("X-Electron-App", "true");
      config.headers.set("Authorization", `Bearer ${linked.token}`);
      return config;
    },
  );

  return instance;
}

let remoteCoreApi: AxiosInstance | null = null;

/** The linked server's core routes, unprefixed. */
export function getRemoteCoreApi(): AxiosInstance {
  if (!remoteCoreApi) {
    remoteCoreApi = createRemoteOriginApiInstance("");
  }
  return remoteCoreApi;
}

/** Hosts, their folders and their status. */
export const hostApi = createApiInstance(getBackendUrl("/host"), "HOST");
/** The same one, under the name most callers use. */
export const sshHostApi = hostApi;
/** Accounts and signing in. */
export const authApi = createApiInstance(getBackendUrl(""), "AUTH");
/** Everything else on the core routes. */
export const rbacApi = createApiInstance(getBackendUrl(""), "RBAC");

dbHealthMonitor.setReachabilityProbe(() =>
  authApi
    .get("/health", {
      timeout: 5000,
      __silentRetry: true,
    } as AxiosRequestConfigExtended)
    .then(
      () => true,
      () => false,
    ),
);

export class ApiError extends Error {
  constructor(
    message: string,
    public status?: number,
    public code?: string,
    /** The server's answer, for callers that need more than the text. */
    public response?: AxiosResponse,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/**
 * Requests that sign someone in. A 401 from one of these means wrong
 * credentials or a wrong code, not an expired session.
 */
export function isLoginRequestUrl(url: string | undefined): boolean {
  if (!url) return false;
  return (
    url.includes("/users/login") ||
    url.includes("/users/totp/verify-login") ||
    /\/users\/auth\/(second-factor\/)?[^/?]+\/verify(\?|$)/.test(url)
  );
}

/** What people read for an answer whose own text would not help them. */
const STATUS_ERRORS: Record<number, [message: string, code: string]> = {
  401: ["Authentication required. Please log in again.", "AUTH_REQUIRED"],
  403: [
    "Access denied. You do not have permission to perform this action.",
    "ACCESS_DENIED",
  ],
  404: [
    "Resource not found. The requested item may have been deleted.",
    "NOT_FOUND",
  ],
  409: ["Conflict. The resource already exists or is in use.", "CONFLICT"],
  422: [
    "Validation error. Please check your input and try again.",
    "VALIDATION_ERROR",
  ],
};

/** Turns an axios error into the ApiError the UI shows. */
function toApiError(error: AxiosError, operation: string): ApiError {
  const { response, config } = error;
  const data = response?.data as
    { message?: string; error?: string; code?: string } | undefined;
  const status = response?.status;
  const ownMessage = data?.message || data?.error || error.message;
  const ownCode = data?.code || data?.error;

  const context: LogContext = {
    operation: "error_handling",
    errorOperation: operation,
    method: config?.method?.toUpperCase(),
    url: config?.url,
    status,
    errorCode: ownCode,
    errorMessage: ownMessage,
  };
  const line = `${status ?? "No answer"}: ${context.method} ${context.url} - ${ownMessage}`;

  if (status !== undefined && status >= 500) {
    apiLogger.error(line, error, context);
    return new ApiError(
      "Server error occurred. Please try again later.",
      status,
      "SERVER_ERROR",
    );
  }
  const known = status === undefined ? undefined : STATUS_ERRORS[status];
  if (!known) {
    apiLogger.error(line, error, context);
    // Login forms read remainingTime from a 429.
    return new ApiError(
      ownMessage || `Failed to ${operation}`,
      status,
      ownCode,
      response,
    );
  }

  const logger = status === 401 || status === 403 ? authLogger : apiLogger;
  logger.warn(line, context);
  const [message, code] = known;
  switch (status) {
    case 401:
      return new ApiError(
        isLoginRequestUrl(config?.url) ? ownMessage : message,
        status,
        ownCode || code,
      );
    case 403:
      return new ApiError(
        ownCode === "TOTP_REQUIRED" ? ownMessage : message,
        status,
        ownCode || code,
        response,
      );
    case 409: {
      const edited = ownCode === "EDIT_CONFLICT";
      if (!edited && ownCode !== "LOGIN_CHANGING") break;
      // The form needs what the record looks like now.
      return new ApiError(
        ownMessage,
        status,
        ownCode,
        edited ? response : undefined,
      );
    }
  }
  return new ApiError(message, status, code);
}

export function handleApiError(error: unknown, operation: string): never {
  if (axios.isAxiosError(error)) throw toApiError(error, operation);
  if (error instanceof ApiError) throw error;
  const message = `Unexpected error during ${operation}: ${getErrorMessage(error)}`;
  apiLogger.error(message, error, {
    operation: "error_handling",
    errorOperation: operation,
  });
  throw new ApiError(message, undefined, "UNKNOWN_ERROR");
}
