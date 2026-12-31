import { useEffect, useState } from "react";
import { getPasswordRules, type PasswordRules } from "@/api/auth-api";

type Translate = (key: string, options?: Record<string, unknown>) => string;

const DEFAULT_RULES: PasswordRules = { minLength: 8, checkBreached: false };

/** The server's rules for a new password. */
export function usePasswordRules(): PasswordRules {
  const [rules, setRules] = useState(DEFAULT_RULES);
  useEffect(() => {
    let alive = true;
    getPasswordRules()
      .then((next) => alive && setRules(next))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  return rules;
}

/** The text for a new password the server refused, or null for other errors. */
export function refusedPasswordText(
  error: unknown,
  t: Translate,
): string | null {
  const data = (
    error as {
      response?: { data?: { code?: unknown; minLength?: unknown } };
    } | null
  )?.response?.data;
  if (data?.code === "PASSWORD_BREACHED") return t("errors.passwordBreached");
  if (data?.code === "PASSWORD_TOO_SHORT")
    return t("errors.minLength", { min: data.minLength });
  return null;
}
