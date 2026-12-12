import type {
  PluginAuthPolicyDecision,
  PluginAuthPolicyInput,
} from "@termix-ssh/plugin-sdk/backend";

/** Admin setting of the "Require two-step login" rule. */
export const RULE_KEY = "requireSecondFactor";

export type SecondFactorRule = "off" | "new-device" | "always";

export function readRule(value: unknown): SecondFactorRule {
  return value === "always" || value === "new-device" ? value : "off";
}

/**
 * The rule for one login. SSO and LDAP logins only take part when second
 * factors run after external logins too, so an identity provider that
 * already asks is never asked twice.
 */
export function decideRule(
  rule: SecondFactorRule,
  input: Pick<PluginAuthPolicyInput, "external">,
  afterExternal: boolean,
): PluginAuthPolicyDecision {
  if (rule === "off" || (input.external && !afterExternal)) return {};
  return { secondFactor: rule };
}
