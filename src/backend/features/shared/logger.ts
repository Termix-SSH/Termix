import type { FeatureLog } from "../types.js";

type Meta = Record<string, unknown>;

export interface FeatureLogger {
  debug: (message: string, meta?: Meta) => void;
  info: (message: string, meta?: Meta) => void;
  success: (message: string, meta?: Meta) => void;
  warn: (message: string, meta?: Meta) => void;
  /** An error, or structured fields, or both. */
  error: (message: string, errorOrMeta?: unknown, meta?: Meta) => void;
}

function withMeta(message: string, meta?: Meta): string {
  if (!meta || Object.keys(meta).length === 0) return message;
  try {
    return `${message} ${JSON.stringify(meta)}`;
  } catch {
    return message;
  }
}

/** ctx.log takes a plain message; this keeps the structured fields readable. */
export function createLogger(log: FeatureLog): FeatureLogger {
  return {
    debug: (message, meta) => log.debug(withMeta(message, meta)),
    info: (message, meta) => log.info(withMeta(message, meta)),
    success: (message, meta) => log.info(withMeta(message, meta)),
    warn: (message, meta) => log.warn(withMeta(message, meta)),
    error: (message, errorOrMeta, meta) => {
      if (errorOrMeta instanceof Error) {
        log.error(withMeta(message, meta), errorOrMeta);
      } else if (errorOrMeta && typeof errorOrMeta === "object") {
        log.error(withMeta(message, { ...errorOrMeta, ...meta }));
      } else if (errorOrMeta) {
        log.error(withMeta(message, meta), new Error(String(errorOrMeta)));
      } else {
        log.error(withMeta(message, meta));
      }
    },
  };
}
