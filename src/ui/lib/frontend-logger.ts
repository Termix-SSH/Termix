type LogLevel = "info" | "warn" | "error" | "success";

export interface LogContext {
  operation?: string;
  userId?: string;
  hostId?: number;
  sessionId?: string;
  requestId?: string;
  duration?: number;
  method?: string;
  url?: string;
  status?: number;
  statusText?: string;
  responseTime?: number;
  retryCount?: number;
  errorCode?: string;
  errorMessage?: string;

  [key: string]: unknown;
}

const LEVEL_TAGS: Record<LogLevel, string> = {
  info: "ℹ️ [INFO]",
  warn: "⚠️ [WARN]",
  error: "❌ [ERROR]",
  success: "✅ [SUCCESS]",
};

/** Leaves out the query when it holds a secret. */
function cleanUrl(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.searchParams.has("password") || parsed.searchParams.has("token"))
      parsed.search = "";
    return parsed.toString();
  } catch {
    return url;
  }
}

function shortUrl(url: string): string {
  try {
    const { hostname, pathname, search } = new URL(url);
    return `${hostname}${pathname}${search}`;
  } catch {
    return url.length > 50 ? url.substring(0, 47) + "..." : url;
  }
}

function statusIcon(status: number): string {
  if (status >= 200 && status < 300) return "✅";
  if (status >= 300 && status < 400) return "↩️";
  if (status >= 400 && status < 500) return "⚠️";
  if (status >= 500) return "❌";
  return "❓";
}

function speedIcon(responseTime: number): string {
  if (responseTime < 100) return "⚡";
  if (responseTime < 500) return "🚀";
  if (responseTime < 1000) return "🏃";
  if (responseTime < 3000) return "🚶";
  return "🐌";
}

/** Writes to the browser console: one line per message, one group per request. */
class FrontendLogger {
  private readonly tag: string;
  private readonly isDevelopment = process.env.NODE_ENV === "development";

  constructor(serviceName: string, serviceIcon: string) {
    this.tag = `${serviceIcon} [${serviceName}]`;
  }

  private line(level: LogLevel, message: string, context?: LogContext): string {
    const time = new Date().toISOString().slice(11, 23);
    const parts: string[] = [];
    if (context && this.isDevelopment) {
      if (context.operation) parts.push(context.operation);
      if (context.userId) parts.push(`user:${context.userId}`);
      if (context.hostId) parts.push(`host:${context.hostId}`);
      if (context.sessionId) parts.push(`session:${context.sessionId}`);
      if (context.responseTime) parts.push(`${context.responseTime}ms`);
      if (context.status) parts.push(`status:${context.status}`);
      if (context.errorCode) parts.push(`code:${context.errorCode}`);
    }
    const details = parts.length > 0 ? ` (${parts.join(", ")})` : "";
    return `[${time}] ${LEVEL_TAGS[level]} ${this.tag} ${message}${details}`;
  }

  info(message: string, context?: LogContext): void {
    console.log(this.line("info", message, context));
  }

  success(message: string, context?: LogContext): void {
    console.log(this.line("success", message, context));
  }

  warn(message: string, context?: LogContext): void {
    console.warn(this.line("warn", message, context));
  }

  error(message: string, error?: unknown, context?: LogContext): void {
    console.error(this.line("error", message, context));
    if (error) console.error("Error details:", error);
  }

  requestStart(method: string, url: string, context?: LogContext): void {
    const clean = cleanUrl(url);
    console.group(`🚀 ${method.toUpperCase()} ${shortUrl(clean)}`);
    this.info(`REQUEST: → Starting request to ${clean}`, {
      ...context,
      operation: "request",
    });
  }

  requestSuccess(
    status: number,
    responseTime: number,
    context?: LogContext,
  ): void {
    this.info(
      `RESPONSE: ← ${statusIcon(status)} ${status} ${speedIcon(responseTime)} ${responseTime}ms`,
      { ...context, status, responseTime, operation: "response" },
    );
    console.groupEnd();
  }

  requestError(
    status: number,
    errorMessage: string,
    responseTime?: number,
    context?: LogContext,
  ): void {
    this.error(`← ${statusIcon(status)} ${status} ${errorMessage}`, undefined, {
      ...context,
      status,
      responseTime,
    });
    console.groupEnd();
  }

  networkError(errorMessage: string, context?: LogContext): void {
    this.error(`🌐 Network Error: ${errorMessage}`, undefined, {
      ...context,
      errorCode: "NETWORK_ERROR",
    });
    console.groupEnd();
  }

  authError(context?: LogContext): void {
    this.warn("SECURITY: 🔐 Authentication Required", {
      ...context,
      operation: "security",
      errorCode: "AUTH_REQUIRED",
    });
    console.groupEnd();
  }
}

export const apiLogger = new FrontendLogger("API", "🌐");
export const authLogger = new FrontendLogger("AUTH", "🔐");
export const sshLogger = new FrontendLogger("SSH", "🖥️");
export const fileLogger = new FrontendLogger("FILE", "📁");
