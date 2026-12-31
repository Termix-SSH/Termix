import type {
  PluginAuthPolicyDecision,
  PluginAuthPolicyInput,
  PluginConnectPolicyDecision,
  PluginConnectPolicyInput,
} from "../../plugins/sdk/backend.js";

type SecondFactorRule = "off" | "new-device" | "always";
type ConnectFactorRule = "off" | "marked" | "all";

export interface LoginRules {
  idleTimeoutMinutes: number;
  /** The session length setting also ends remembered sign-ins. */
  limitRemembered: boolean;
  rememberDevice: boolean;
  secondFactor: SecondFactorRule;
  connectFactor: ConnectFactorRule;
  connectFactorMinutes: number;
  newDeviceNotice: boolean;
}

const DEFAULT_CONNECT_MINUTES = 60;

function wholeNumber(value: unknown): number {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : 0;
}

export function readSecondFactorRule(value: unknown): SecondFactorRule {
  return value === "always" || value === "new-device" ? value : "off";
}

export function stricterRule(
  a: SecondFactorRule,
  b: SecondFactorRule,
): SecondFactorRule {
  if (a === "always" || b === "always") return "always";
  return a === "new-device" || b === "new-device" ? "new-device" : "off";
}

/** Settings as stored, with anything odd turned into its default. */
export function readRules(values: Record<string, unknown>): LoginRules {
  const connect = values.connectFactor;
  return {
    idleTimeoutMinutes: wholeNumber(values.idleTimeoutMinutes),
    limitRemembered: values.limitRemembered === true,
    rememberDevice: values.rememberDevice !== false,
    secondFactor: readSecondFactorRule(values.secondFactor),
    connectFactor: connect === "all" || connect === "marked" ? connect : "off",
    connectFactorMinutes:
      wholeNumber(values.connectFactorMinutes) || DEFAULT_CONNECT_MINUTES,
    newDeviceNotice: values.newDeviceNotice === true,
  };
}

export interface CoreLoginSettings {
  sessionHours: number;
  /** Second factors run after SSO and LDAP logins too. */
  afterExternal: boolean;
}

export function decide(
  rules: LoginRules,
  input: Pick<PluginAuthPolicyInput, "external">,
  core: CoreLoginSettings,
): PluginAuthPolicyDecision {
  const decision: PluginAuthPolicyDecision = {};
  if (!rules.rememberDevice) decision.allowRememberDevice = false;
  if (rules.limitRemembered) {
    decision.maxSessionSeconds = core.sessionHours * 3600;
  }
  if (rules.idleTimeoutMinutes > 0) {
    decision.idleTimeoutSeconds = rules.idleTimeoutMinutes * 60;
  }
  if (rules.secondFactor !== "off" && (!input.external || core.afterExternal)) {
    decision.secondFactor = rules.secondFactor;
  }
  return decision;
}

/** Whether this connect has to ask, before looking at the host's own mark. */
export function connectFactorApplies(
  rules: LoginRules,
  input: Pick<PluginConnectPolicyInput, "interactive" | "stepUpAt">,
  now = Date.now(),
): boolean {
  if (rules.connectFactor === "off" || !input.interactive) return false;
  const window = rules.connectFactorMinutes * 60_000;
  return !input.stepUpAt || now - input.stepUpAt >= window;
}

/** The session view asks for the factor itself when it sees this tab name. */
export const VERIFY_DECISION: PluginConnectPolicyDecision = {
  decision: "request",
  reason: "Enter your second factor to connect to this host.",
  requestTab: "connect-verify",
  requestKind: "verify",
};
