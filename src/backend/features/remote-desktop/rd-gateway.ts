import type { FeatureContext } from "../types.js";
import { asPort, parseObject } from "../../utils/values.js";
import { hostLock } from "../../hosts/locks.js";
import { touchHost } from "../../hosts/host-plugin-settings.js";
import {
  GATEWAY_CAN_ASK,
  GATEWAY_CERTIFICATE,
  GATEWAY_CONSENT,
} from "./engine/worker/rdp/gateway/settings.js";

const HOSTNAME = "gateway-hostname";
const PORT = "gateway-port";
/** The host setting with the certificate someone trusted for its gateway. */
const TRUSTED_KEY = "rdpGatewayCertificate";

export interface GatewayAddress {
  host: string;
  port: number;
}

/** The RD Gateway in a session's settings, or null when it goes direct. */
export function gatewayIn(
  config: Record<string, unknown>,
): GatewayAddress | null {
  const host = String(config[HOSTNAME] ?? "").trim();
  return host ? { host, port: asPort(config[PORT]) ?? 443 } : null;
}

/** The same settings with a clean gateway address, or with none at all. */
export function withGateway(
  config: Record<string, unknown>,
  gateway: GatewayAddress | null,
): Record<string, unknown> {
  const { [HOSTNAME]: _host, [PORT]: _port, ...rest } = config;
  return gateway
    ? { ...rest, [HOSTNAME]: gateway.host, [PORT]: gateway.port }
    : rest;
}

export const digest = (value: unknown): string => {
  const text = typeof value === "string" ? value.trim().toLowerCase() : "";
  return /^[0-9a-f]{64}$/.test(text) ? text : "";
};

/** What the person answered to the gateway's questions, from a request body. */
export function gatewayAnswers(body: Record<string, unknown>) {
  return {
    certificate: digest(body.gatewayCertificate),
    consent: digest(body.gatewayConsent),
    canAsk: body.canAnswerGateway === true,
  };
}

type Answers = ReturnType<typeof gatewayAnswers>;

export function answerSettings(
  answers: Answers,
  trusted = "",
): Record<string, string> {
  const certificate = answers.certificate || trusted;
  return {
    ...(certificate ? { [GATEWAY_CERTIFICATE]: certificate } : {}),
    ...(answers.consent ? { [GATEWAY_CONSENT]: answers.consent } : {}),
    ...(answers.canAsk ? { [GATEWAY_CAN_ASK]: "true" } : {}),
  };
}

const nameOf = ({ host, port }: GatewayAddress) =>
  `${host.toLowerCase()}:${port}`;

/** The certificate trusted for this gateway. Another gateway starts over. */
export function trustedCertificate(
  stored: unknown,
  gateway: GatewayAddress,
): string {
  const saved = parseObject(stored);
  return saved?.gateway === nameOf(gateway) ? digest(saved.fingerprint) : "";
}

/**
 * Keeps a certificate the person just trusted. Someone who can't edit the
 * host trusts it for this session only.
 */
export async function rememberCertificate(
  ctx: FeatureContext,
  hostId: number,
  gateway: GatewayAddress,
  fingerprint: string,
): Promise<void> {
  if (!fingerprint || !(await mayKeep(ctx, hostId))) return;
  const stored = (await ctx.settings.getAll("host", hostId))[TRUSTED_KEY];
  if (trustedCertificate(stored, gateway) === fingerprint) return;
  await keepTrust(ctx, hostId, {
    key: TRUSTED_KEY,
    value: { gateway: nameOf(gateway), fingerprint },
    action: "rdp_gateway_certificate_trusted",
    name: nameOf(gateway),
  });
}

export async function mayKeep(
  ctx: FeatureContext,
  hostId: number,
): Promise<boolean> {
  if (hostLock(hostId)) return false;
  return (await ctx.hosts.checkAccess(hostId, "edit")).hasAccess;
}

export async function keepTrust(
  ctx: FeatureContext,
  hostId: number,
  trust: { key: string; value: unknown; action: string; name: string },
): Promise<void> {
  await ctx.settings.setHost(hostId, trust.key, trust.value);
  await touchHost(hostId);
  await ctx.audit.record({
    action: trust.action,
    resourceType: "host",
    resourceId: String(hostId),
    resourceName: trust.name,
    success: true,
  });
}
