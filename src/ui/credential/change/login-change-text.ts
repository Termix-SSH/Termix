import type { StatusTone } from "@/components/status-tone";
import { ApiError } from "@/api/client";
import { TEST_REASONS } from "@/lib/host-test-reasons";
import type { LoginChangeHost } from "@/api/login-change-api";

type Translate = (key: string, options?: Record<string, unknown>) => string;

export const STATE_TONE: Record<LoginChangeHost["state"], StatusTone> = {
  waiting: "idle",
  changing: "info",
  removing: "info",
  done: "ok",
  kept: "warn",
  unsure: "bad",
};

/** Why a host can't be, or was not, changed. */
export function reasonText(t: Translate, reason: string): string {
  const key = `loginChange.reason.${reason}`;
  const text = t(key, { defaultValue: "" });
  if (text) return text;
  const [, side, why] = /^(old|new)-(.+)$/.exec(reason) ?? [];
  // A host that could not be reached says the same as in the host test.
  if (side === "new") return t("loginChange.reason.new-unreachable");
  // Its sentences end in a period, the lines here don't.
  return t(TEST_REASONS[why ?? reason] ?? TEST_REASONS.other).replace(
    /\.$/,
    "",
  );
}

export function errorText(t: Translate, error: unknown): string {
  const code = error instanceof ApiError ? error.code : undefined;
  return (
    (code && t(`loginChange.error.${code}`, { defaultValue: "" })) ||
    t("loginChange.error.other")
  );
}
