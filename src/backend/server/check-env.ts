/**
 * Values Termix doesn't understand in the environment variables it reads.
 * They fall back to a default without a word, so the log names them. The ones
 * a start can't go on with (DATABASE_DIALECT, DATABASE_POOL_MAX and the keys)
 * stop it with their own message.
 */
import { systemLogger } from "../logging/logger.js";

interface Rule {
  valid: RegExp;
  expected: string;
  names: string[];
}

const NUMBER = /^\d+$/;

const RULES: Rule[] = [
  {
    valid: /^(true|false)$/,
    expected: "true or false",
    names: [
      "ENABLE_SSL",
      "DB_FILE_ENCRYPTION",
      "TERMIX_REQUIRE_EXTERNAL_SECRETS",
      "TERMIX_REQUIRE_SIGNED_PLUGINS",
      "SERVE_OPENAPI",
      "EXTERNAL_FORCE_HTTPS",
      "OIDC_SIGN_OUT_AT_PROVIDER",
    ],
  },
  {
    valid: /^(true|false)$/i,
    expected: "true or false",
    names: [
      "ALLOW_PASSWORD_LOGIN",
      "ALLOW_PASSWORD_RESET",
      "ALLOW_REGISTRATION",
      "ALLOWED_ADDRESSES_OFF",
      "ENABLE_TELEMETRY",
      "EXTERNAL_ALLOW_REGISTRATION",
      "OIDC_ENV_OVERRIDE",
      "OIDC_LEGACY_CALLBACK",
      "OIDC_SILENT_LOGIN_DEFAULT",
      "TERMIX_ALLOW_MULTIPLE_INSTANCES",
      "TRUSTED_PROXY_AUTH_ENABLED",
    ],
  },
  {
    valid: /^(true|false|1|0|yes|no)$/i,
    expected: "true or false",
    names: ["ALLOW_EMPTY_DATA_DIR", "TERMIX_SAFE_LAYOUT", "TERMIX_SAFE_MODE"],
  },
  {
    valid: NUMBER,
    expected: "a whole number",
    names: [
      "AUDIT_LOG_MAX_ENTRIES",
      "AUDIT_LOG_RETENTION_DAYS",
      "DATABASE_SLOW_QUERY_MS",
      "METRICS_POLL_CONCURRENCY",
      "PLUGIN_MAX_KV_KEYS",
      "PORT",
      "SETTINGS_CACHE_REFRESH_SECONDS",
      "SNIPPET_EXECUTION_TIMEOUT_SECONDS",
      "SSL_PORT",
      "TERMIX_ADMIN_HOLD_MINUTES",
      "TERMIX_PLUGIN_CPU_LIMIT",
      "TERMIX_PLUGIN_IDLE_MINUTES",
      "TERMIX_PLUGIN_MEMORY_MB",
      "TERMIX_PLUGIN_PUBLIC_RATE_LIMIT",
    ],
  },
  {
    valid: /^(debug|info|warn|error|success)$/i,
    expected: "debug, info, warn or error",
    names: ["LOG_LEVEL"],
  },
  {
    valid: /^(iso|24h)$/i,
    expected: "iso or 24h",
    names: ["LOG_TIMESTAMP_FORMAT"],
  },
  {
    valid: /^https?:\/\/./i,
    expected: "an http or https address",
    names: ["AUDIT_LOG_FORWARD_URL"],
  },
];

/** One line for each, without the value: someone may have mixed two up. */
export function envProblems(env: NodeJS.ProcessEnv = process.env): string[] {
  return RULES.flatMap(({ valid, expected, names }) =>
    names
      .filter((name) => {
        const value = env[name]?.trim();
        return !!value && !valid.test(value);
      })
      .map((name) => `${name} should be ${expected}`),
  );
}

export function logEnvProblems(env: NodeJS.ProcessEnv = process.env): void {
  const problems = envProblems(env);
  if (problems.length === 0) return;
  systemLogger.warn(
    `These environment variables have a value Termix doesn't understand: ${problems.join(", ")}`,
    { operation: "env_check" },
  );
}
