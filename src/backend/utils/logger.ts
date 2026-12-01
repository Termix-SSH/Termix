import chalk, { type ChalkInstance } from "chalk";
import { inspect } from "util";
import {
  recordLogLine,
  setLogBufferMask,
  withoutCapture,
  type BufferedLevel,
} from "./log-buffer.js";

export type LogLevel = "debug" | "info" | "warn" | "error" | "success";

const LOG_LEVEL_PRIORITY: Record<LogLevel, number> = {
  debug: 0,
  info: 1,
  success: 1,
  warn: 2,
  error: 3,
};

let globalLogLevel: LogLevel = "info";

export function setGlobalLogLevel(level: string): void {
  const normalized = level.toLowerCase();
  if (normalized in LOG_LEVEL_PRIORITY) {
    globalLogLevel = normalized as LogLevel;
  }
}

export function getGlobalLogLevel(): LogLevel {
  return globalLogLevel;
}

// Initialize from environment variable if set
const envLogLevel = process.env.LOG_LEVEL?.toLowerCase();
if (envLogLevel && envLogLevel in LOG_LEVEL_PRIORITY) {
  globalLogLevel = envLogLevel as LogLevel;
}

export interface LogContext {
  service?: string;
  /** Printed to the console only, never kept for the UI or a report. */
  private?: boolean;
  operation?: string;
  userId?: string;
  hostId?: number;
  sessionId?: string;
  requestId?: string;
  duration?: number;
  [key: string]: unknown;
}

const SENSITIVE_FIELDS = [
  "password",
  "passphrase",
  "key",
  "privateKey",
  "publicKey",
  "token",
  "secret",
  "clientSecret",
  "keyPassword",
  "credentialId",
  "authToken",
  "jwt",
  "session",
  "cookie",
];

// Any key containing one of these is masked, whatever its case.
const SENSITIVE_PARTS = [
  "password",
  "passphrase",
  "secret",
  "token",
  "privatekey",
  "apikey",
  "authorization",
  "cookie",
  "jwt",
];

function isSensitiveKey(key: string): boolean {
  if (SENSITIVE_FIELDS.includes(key)) return true;
  const lower = key.toLowerCase();
  return SENSITIVE_PARTS.some((part) => lower.includes(part));
}

/** Secrets that can turn up inside free text: messages, errors, URLs. */
const SECRET_PATTERNS: [RegExp, string][] = [
  [
    /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g,
    "[PRIVATE KEY]",
  ],
  [/\btmx_[A-Za-z0-9]{16,}/g, "tmx_[MASKED]"],
  [/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [MASKED]"],
  [/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, "[JWT]"],
  [/\bsysenc:v\d+:[^\s"',]+/g, "sysenc:[MASKED]"],
  [/(:\/\/[^/\s:@]+:)[^@\s/]+@/g, "$1[MASKED]@"],
  [
    /([?&;\s](?:token|ticket|jwt|temp_token|access_token|refresh_token|id_token|password|secret|api_key|apikey|code)=)[^&\s;]+/gi,
    "$1[MASKED]",
  ],
];

/** Masks secrets found in a piece of text. */
export function redactText(text: string): string {
  let out = text;
  for (const [pattern, replacement] of SECRET_PATTERNS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

setLogBufferMask(redactText);

function redactValue(value: unknown, depth = 0): unknown {
  if (typeof value === "string") return redactText(value);
  if (!value || typeof value !== "object" || depth > 4) return value;
  if (value instanceof Error) return value;
  if (Array.isArray(value)) {
    return value.map((item) => redactValue(item, depth + 1));
  }
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    out[key] =
      isSensitiveKey(key) && item !== undefined && item !== null
        ? typeof item === "boolean"
          ? item
            ? "[PRESENT]"
            : "[ABSENT]"
          : "[MASKED]"
        : redactValue(item, depth + 1);
  }
  return out;
}

/**
 * Masks secret looking keys and text anywhere in a JSON-like value. Unlike the
 * log masking it never hands back a deep value unchecked.
 */
export function redactData(value: unknown, depth = 0): unknown {
  if (typeof value === "string") return redactText(value);
  if (!value || typeof value !== "object") return value;
  if (depth > 12) return "[too deep]";
  if (Array.isArray(value)) {
    return value.map((item) => redactData(item, depth + 1));
  }
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    out[key] =
      isSensitiveKey(key) && item !== undefined && item !== null
        ? typeof item === "boolean"
          ? item
          : "[MASKED]"
        : redactData(item, depth + 1);
  }
  return out;
}

/** An error printed with its message and stack masked. */
export function redactError(error: unknown): string {
  if (error instanceof Error) {
    const text = error.stack || `${error.name}: ${error.message}`;
    const cause =
      error.cause !== undefined
        ? `\nCaused by: ${redactError(error.cause)}`
        : "";
    return redactText(text) + cause;
  }
  return redactText(
    typeof error === "string"
      ? error
      : inspect(redactValue(error), { depth: 4 }),
  );
}

const TRUNCATE_FIELDS = ["data", "content", "body", "response", "request"];

export class Logger {
  private serviceName: string;
  private serviceIcon: string;
  private serviceColor: string;
  private logCounts = new Map<string, { count: number; lastLog: number }>();
  private readonly RATE_LIMIT_WINDOW = 60000;
  private readonly RATE_LIMIT_MAX = 10;

  constructor(serviceName: string, serviceIcon: string, serviceColor: string) {
    this.serviceName = serviceName;
    this.serviceIcon = serviceIcon;
    this.serviceColor = serviceColor;
  }

  private getTimeStamp(): string {
    const now = new Date();
    const format = process.env.LOG_TIMESTAMP_FORMAT?.toLowerCase();
    let time: string;
    if (format === "iso") {
      time = now.toISOString();
    } else if (format === "24h") {
      time = now.toLocaleTimeString("en-GB", { hour12: false });
    } else {
      time = now.toLocaleTimeString();
    }
    return chalk.gray(`[${time}]`);
  }

  private sanitizeContext(context: LogContext): LogContext {
    const sanitized = redactValue(context) as LogContext;

    for (const field of TRUNCATE_FIELDS) {
      if (
        sanitized[field] &&
        typeof sanitized[field] === "string" &&
        sanitized[field].length > 100
      ) {
        sanitized[field] = sanitized[field].substring(0, 100) + "...";
      }
    }

    return sanitized;
  }

  private formatMessage(
    level: LogLevel,
    message: string,
    context?: LogContext,
  ): string {
    const timestamp = this.getTimeStamp();
    const levelColor = this.getLevelColor(level);
    const serviceTag = chalk.hex(this.serviceColor)(`[${this.serviceIcon}]`);
    const levelTag = levelColor(`[${level.toUpperCase()}]`);

    let contextStr = "";
    if (context) {
      const sanitizedContext = this.sanitizeContext(context);
      const contextParts = [];
      if (sanitizedContext.operation)
        contextParts.push(`op:${sanitizedContext.operation}`);
      if (sanitizedContext.userId)
        contextParts.push(`user:${sanitizedContext.userId}`);
      if (sanitizedContext.hostId)
        contextParts.push(`host:${sanitizedContext.hostId}`);
      if (sanitizedContext.sessionId)
        contextParts.push(`session:${sanitizedContext.sessionId}`);
      if (sanitizedContext.requestId)
        contextParts.push(`req:${sanitizedContext.requestId}`);
      if (sanitizedContext.source)
        contextParts.push(`source:${sanitizedContext.source}`);
      if (sanitizedContext.sequence !== undefined)
        contextParts.push(`seq:${sanitizedContext.sequence}`);
      if (sanitizedContext.clientUploadTimestamp)
        contextParts.push(
          `clientUpload:${sanitizedContext.clientUploadTimestamp}`,
        );
      if (sanitizedContext.serverReceivedAt)
        contextParts.push(
          `serverReceived:${sanitizedContext.serverReceivedAt}`,
        );
      if (sanitizedContext.bytes !== undefined)
        contextParts.push(`bytes:${sanitizedContext.bytes}`);
      if (sanitizedContext.duration)
        contextParts.push(`duration:${sanitizedContext.duration}ms`);
      if (sanitizedContext.error)
        contextParts.push(`error:${sanitizedContext.error}`);

      if (contextParts.length > 0) {
        contextStr = chalk.gray(` [${contextParts.join(",")}]`);
      }
    }

    return `${timestamp} ${levelTag} ${serviceTag} ${redactText(message)}${contextStr}`;
  }

  private getLevelColor(level: LogLevel): ChalkInstance {
    switch (level) {
      case "debug":
        return chalk.magenta;
      case "info":
        return chalk.cyan;
      case "warn":
        return chalk.yellow;
      case "error":
        return chalk.redBright;
      case "success":
        return chalk.greenBright;
      default:
        return chalk.white;
    }
  }

  private shouldLog(level: LogLevel, message: string): boolean {
    if (LOG_LEVEL_PRIORITY[level] < LOG_LEVEL_PRIORITY[globalLogLevel]) {
      return false;
    }

    const now = Date.now();
    const logKey = `${level}:${message}`;
    const logInfo = this.logCounts.get(logKey);

    if (logInfo) {
      if (now - logInfo.lastLog < this.RATE_LIMIT_WINDOW) {
        logInfo.count++;
        if (logInfo.count > this.RATE_LIMIT_MAX) {
          return false;
        }
      } else {
        logInfo.count = 1;
        logInfo.lastLog = now;
      }
    } else {
      this.logCounts.set(logKey, { count: 1, lastLog: now });
    }

    return true;
  }

  private emit(
    level: LogLevel,
    print: (line: string) => void,
    message: string,
    context?: LogContext,
    error?: unknown,
  ): void {
    if (!this.shouldLog(level, message)) return;
    const line = this.formatMessage(level, message, context);
    const errorText = error ? redactError(error) : null;
    withoutCapture(() => {
      print(line);
      if (errorText) console.error(errorText);
    });
    if (context?.private) return;
    try {
      recordLogLine({
        level: level as BufferedLevel,
        service: this.serviceName,
        text: errorText
          ? `${line}
${errorText}`
          : line,
        pluginId:
          typeof context?.pluginId === "string" ? context.pluginId : undefined,
        operation:
          typeof context?.operation === "string"
            ? context.operation
            : undefined,
      });
    } catch {
      // Keeping a copy must never break logging.
    }
  }

  debug(message: string, context?: LogContext): void {
    this.emit("debug", console.debug, message, context);
  }

  info(message: string, context?: LogContext): void {
    this.emit("info", console.log, message, context);
  }

  warn(message: string, context?: LogContext): void {
    this.emit("warn", console.warn, message, context);
  }

  error(message: string, error?: unknown, context?: LogContext): void {
    this.emit("error", console.error, message, context, error);
  }

  success(message: string, context?: LogContext): void {
    this.emit("success", console.log, message, context);
  }

  auth(message: string, context?: LogContext): void {
    this.info(`AUTH: ${message}`, { ...context, operation: "auth" });
  }

  db(message: string, context?: LogContext): void {
    this.info(`DB: ${message}`, { ...context, operation: "database" });
  }

  ssh(message: string, context?: LogContext): void {
    this.info(`SSH: ${message}`, { ...context, operation: "ssh" });
  }

  file(message: string, context?: LogContext): void {
    this.info(`FILE: ${message}`, { ...context, operation: "file" });
  }

  api(message: string, context?: LogContext): void {
    this.info(`API: ${message}`, { ...context, operation: "api" });
  }

  request(message: string, context?: LogContext): void {
    this.info(`REQUEST: ${message}`, { ...context, operation: "request" });
  }

  response(message: string, context?: LogContext): void {
    this.info(`RESPONSE: ${message}`, { ...context, operation: "response" });
  }

  connection(message: string, context?: LogContext): void {
    this.info(`CONNECTION: ${message}`, {
      ...context,
      operation: "connection",
    });
  }

  disconnect(message: string, context?: LogContext): void {
    this.info(`DISCONNECT: ${message}`, {
      ...context,
      operation: "disconnect",
    });
  }

  retry(message: string, context?: LogContext): void {
    this.warn(`RETRY: ${message}`, { ...context, operation: "retry" });
  }
}

export const databaseLogger = new Logger("DATABASE", "🗄️", "#6366f1");
export const sshLogger = new Logger("SSH", "🖥️", "#0ea5e9");
export const fileLogger = new Logger("FILE", "📁", "#f59e0b");
export const apiLogger = new Logger("API", "🌐", "#3b82f6");
export const authLogger = new Logger("AUTH", "🔐", "#ef4444");
export const systemLogger = new Logger("SYSTEM", "🚀", "#14b8a6");
export const versionLogger = new Logger("VERSION", "📦", "#8b5cf6");
export const dashboardLogger = new Logger("DASHBOARD", "📊", "#ec4899");
export const pluginLogger = new Logger("PLUGIN", "🧩", "#84cc16");
export const syncLogger = new Logger("SYNC", "🔄", "#06b6d4");

export const logger = systemLogger;
