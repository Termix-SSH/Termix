/**
 * Connect policy from plugins through ctx.hosts.connectPolicy.provide. Core
 * asks every provider before it builds an SSH config or hands out a remote
 * desktop login, and the strictest answer wins: deny, then request, then
 * allow. A provider that throws denies, since letting a session through when
 * the access rule is broken is worse than a failed connect. No provider means
 * allow.
 */

import type {
  PluginConnectPolicyDecision,
  PluginConnectPolicyInput,
  PluginConnectPolicyProvider,
} from "../plugins/sdk/backend.js";
import { pluginLogger } from "../logging/logger.js";
import { loginRulesRunning } from "../auth/policy.js";
import { stepUpAt } from "../auth/step-up.js";
import { getErrorMessage } from "../utils/error-message.js";

interface Entry {
  pluginId: string;
  provider: PluginConnectPolicyProvider;
}

const providers = new Map<symbol, Entry>();

type ConnectPolicyResult =
  | { decision: "allow" }
  | {
      decision: "deny" | "request";
      reason: string;
      pluginId: string;
      requestTab: string | null;
      requestKind?: "verify";
    };

export class ConnectPolicyError extends Error {
  readonly status = 403;
  readonly code: "access-denied" | "access-required";
  /** Copies of the result's tab, which travel to plugin processes. */
  readonly requestTab?: string;
  readonly requestKind?: string;
  constructor(
    readonly result: Exclude<ConnectPolicyResult, { decision: "allow" }>,
  ) {
    super(result.reason);
    this.name = "ConnectPolicyError";
    this.code =
      result.decision === "request" ? "access-required" : "access-denied";
    if (result.requestTab) this.requestTab = result.requestTab;
    if (result.requestKind) this.requestKind = result.requestKind;
  }

  /** The refusal as a connect outcome. */
  toOutcome() {
    return {
      status: "error" as const,
      code: this.code,
      message: this.message,
      ...(this.requestTab ? { requestTab: this.requestTab } : {}),
      ...(this.requestKind ? { requestKind: this.requestKind } : {}),
    };
  }

  /** The body routes send back, so a client can offer the request tab. */
  toJSON(): {
    error: string;
    code: string;
    requestTab: string | null;
    requestKind?: string;
    pluginId: string;
  } {
    return {
      error: this.message,
      code: this.code,
      requestTab: this.result.requestTab,
      ...(this.result.requestKind
        ? { requestKind: this.result.requestKind }
        : {}),
      pluginId: this.result.pluginId,
    };
  }
}

/** The same body for a connect outcome, null when no policy refused it. */
export function accessRefusalBody(
  outcome: unknown,
): { error: string; code: string; requestTab: string | null } | null {
  const refused = (outcome ?? {}) as Record<string, unknown>;
  if (refused.code !== "access-required" && refused.code !== "access-denied")
    return null;
  return {
    error: String(refused.message ?? ""),
    code: refused.code,
    requestTab:
      typeof refused.requestTab === "string" ? refused.requestTab : null,
    ...(refused.requestKind === "verify" ? { requestKind: "verify" } : {}),
  };
}

export function provideConnectPolicy(
  pluginId: string,
  provider: PluginConnectPolicyProvider,
): () => void {
  const key = Symbol(pluginId);
  providers.set(key, { pluginId, provider });
  return () => {
    providers.delete(key);
  };
}

/** Test seam. */
export function clearConnectPolicies(): void {
  providers.clear();
}

export function hasConnectPolicies(): boolean {
  return providers.size > 0;
}

/**
 * The hosts that status checks may contact: those every probe provider
 * allows. A provider that throws denies, but only for providers that asked
 * for probes, so a broken policy can't hide every host.
 */
export async function probeAllowedHostIds(
  userId: string,
  hostIds: number[],
): Promise<Set<number>> {
  const probing = [...providers.values()].filter(
    (entry) => entry.provider.probes === true,
  );
  if (probing.length === 0) return new Set(hostIds);
  const allowed = new Set<number>();
  for (const hostId of hostIds) {
    let ok = true;
    for (const entry of probing) {
      try {
        const answer = await entry.provider.check({
          userId,
          hostId,
          protocol: "ssh",
          purpose: "status",
          profile: "probe",
          interactive: false,
          origin: "core",
          stepUpAt: stepUpAt(userId),
        });
        if (answer && answer.decision !== "allow") ok = false;
      } catch {
        ok = false;
      }
      if (!ok) break;
    }
    if (ok) allowed.add(hostId);
  }
  return allowed;
}

const UNCHECKED = "Access to this host can't be checked right now";

const RANK = { allow: 0, request: 1, deny: 2 } as const;

function plainTab(value: unknown): string | null {
  return typeof value === "string" &&
    /^[a-z0-9][a-z0-9:_.-]{0,80}$/i.test(value)
    ? value
    : null;
}

export async function evaluateConnectPolicy(
  input: PluginConnectPolicyInput,
): Promise<ConnectPolicyResult> {
  let result: ConnectPolicyResult = { decision: "allow" };
  const asked = { ...input, stepUpAt: stepUpAt(input.userId) };
  for (const entry of providers.values()) {
    let decision: PluginConnectPolicyDecision;
    try {
      decision = (await entry.provider.check(asked)) ?? { decision: "allow" };
    } catch (error) {
      pluginLogger.warn("Connect policy failed, refusing the connection", {
        operation: "connect_policy",
        pluginId: entry.pluginId,
        hostId: input.hostId,
        error: getErrorMessage(error),
      });
      decision = {
        decision: "deny",
        reason: UNCHECKED,
      };
    }
    const kind =
      decision.decision === "deny" || decision.decision === "request"
        ? decision.decision
        : "allow";
    if (RANK[kind] <= RANK[result.decision]) continue;
    if (kind === "allow") continue;
    const reason =
      "reason" in decision && typeof decision.reason === "string"
        ? decision.reason.slice(0, 300)
        : "";
    result = {
      decision: kind,
      reason:
        reason ||
        (kind === "request"
          ? "This host needs approved access"
          : "Access to this host is not allowed"),
      pluginId: entry.pluginId,
      requestTab:
        kind === "request" && "requestTab" in decision
          ? plainTab(decision.requestTab)
          : null,
      ...(kind === "request" &&
      "requestKind" in decision &&
      decision.requestKind === "verify"
        ? { requestKind: "verify" as const }
        : {}),
    };
  }
  return result;
}

async function auditRefusal(
  input: PluginConnectPolicyInput,
  result: Exclude<ConnectPolicyResult, { decision: "allow" }>,
): Promise<void> {
  const audit = await import("../audit/audit-logger.js");
  const username = await audit
    .getAuditUsername(input.userId)
    .catch(() => input.userId);
  void audit.logAudit({
    userId: input.userId,
    username,
    action: "connect_policy_denied",
    resourceType: "host",
    resourceId: String(input.hostId),
    details: `${input.protocol} ${result.decision} by ${result.pluginId}: ${result.reason}`,
    success: false,
  });
}

/** Throws ConnectPolicyError when a provider denies or wants a request. */
export async function assertConnectAllowed(
  input: PluginConnectPolicyInput,
): Promise<void> {
  // Only a person's own connect is ever asked for a second factor.
  const checked = !input.interactive || (await loginRulesRunning());
  if (checked && providers.size === 0) return;
  const result: ConnectPolicyResult = checked
    ? await evaluateConnectPolicy(input)
    : {
        decision: "deny",
        reason: UNCHECKED,
        pluginId: "login-security",
        requestTab: null,
      };
  if (result.decision === "allow") return;
  await auditRefusal(input, result).catch(() => {});
  throw new ConnectPolicyError(result);
}
