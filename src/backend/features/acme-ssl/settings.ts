import { isIP } from "node:net";
import { domainToASCII } from "node:url";
import { isPrivateAddress } from "../../hosts/net-guard.js";
import { isRedactedSecret } from "../../plugins/sdk/settings.js";
import { plainAddress } from "../../tls/certificate.js";
import type { FeatureContext } from "../types.js";

export type AcmeProvider = "letsencrypt" | "letsencrypt-staging" | "custom";
/** "dns-plugin" went away with the DNS plugin; it only comes from old setups. */
export type AcmeCheck = "http-01" | "dns-cloudflare" | "dns-plugin";

export interface AcmeSettings {
  autoRenew: boolean;
  domain: string;
  email: string;
  provider: AcmeProvider;
  directoryUrl: string;
  challengeType: AcmeCheck;
  cloudflareToken: string;
}

export const SETTING_KEYS = [
  "autoRenew",
  "domain",
  "email",
  "provider",
  "directoryUrl",
  "challengeType",
  "cloudflareToken",
] as const;

const DIRECTORIES: Record<Exclude<AcmeProvider, "custom">, string> = {
  letsencrypt: "https://acme-v02.api.letsencrypt.org/directory",
  "letsencrypt-staging":
    "https://acme-staging-v02.api.letsencrypt.org/directory",
};

const LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;

/** The plain name or address in what someone typed, with nothing around it. */
export function cleanDomain(value: unknown): string {
  if (typeof value !== "string") return "";
  const typed = value
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/[/?#].*$/, "");
  const address = /^\[([^\]]+)\](:\d+)?$/.exec(typed)?.[1] ?? typed;
  if (isIP(address) === 6) return plainAddress(address);
  const name = typed.replace(/:\d+$/, "").replace(/\.$/, "").toLowerCase();
  return domainToASCII(name) || name;
}

/** An address a public authority can't reach is only good for your own. */
export function isAddress(name: string, options: { local: boolean }): boolean {
  return isIP(name) !== 0 && (options.local || !isPrivateAddress(name));
}

export function isDomain(
  name: string,
  options: { wildcard: boolean; local: boolean },
): boolean {
  if (name.length > 253 || isIP(name)) return false;
  const labels = name.split(".");
  if (options.wildcard && labels[0] === "*" && labels.length > 2)
    labels.shift();
  return (
    (options.local || labels.length > 1) &&
    labels.every((label) => LABEL.test(label))
  );
}

function isDirectoryUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}

export async function readSettings(
  ctx: Pick<FeatureContext, "settings" | "log">,
): Promise<AcmeSettings> {
  const text = async (key: string) => {
    const value = await ctx.settings.get(key);
    return typeof value === "string" ? value.trim() : "";
  };
  const provider = await text("provider");
  const challengeType = await text("challengeType");
  const domain = cleanDomain(await text("domain"));
  return {
    autoRenew: (await ctx.settings.get("autoRenew")) === true,
    domain,
    email: await text("email"),
    provider:
      provider === "letsencrypt-staging" || provider === "custom"
        ? provider
        : "letsencrypt",
    directoryUrl: await text("directoryUrl"),
    // An address is not in DNS, so only port 80 can prove it.
    challengeType:
      !isIP(domain) &&
      (challengeType === "dns-cloudflare" || challengeType === "dns-plugin")
        ? challengeType
        : "http-01",
    // One that no longer opens counts as missing, so the admin hears of it.
    cloudflareToken: await text("cloudflareToken").catch((error) => {
      ctx.log.error("The saved Cloudflare token could not be read", error);
      return "";
    }),
  };
}

export function directoryUrlFor(settings: AcmeSettings): string {
  return settings.provider === "custom"
    ? settings.directoryUrl
    : DIRECTORIES[settings.provider];
}

/** The setting a request can't start without, or null when all are there. */
export function missingSetting(
  settings: AcmeSettings,
): "domain" | "directoryUrl" | "cloudflareToken" | null {
  if (!settings.domain) return "domain";
  if (
    settings.provider === "custom" &&
    !isDirectoryUrl(settings.directoryUrl)
  ) {
    return "directoryUrl";
  }
  if (
    settings.challengeType === "dns-cloudflare" &&
    !settings.cloudflareToken
  ) {
    return "cloudflareToken";
  }
  return null;
}

/** Checks a settings save. Returns field key to message. */
export function checkSettings(
  values: Record<string, unknown>,
  saved: Pick<AcmeSettings, "provider" | "challengeType">,
): Record<string, string> {
  const errors: Record<string, string> = {};
  const text = (key: string) =>
    typeof values[key] === "string" ? (values[key] as string).trim() : "";

  const domain = cleanDomain(values.domain);
  const local = (values.provider ?? saved.provider) === "custom";
  if (isIP(domain)) {
    if (!isAddress(domain, { local })) {
      errors.domain =
        "A public certificate authority can't check a private address";
    }
  } else if (
    domain &&
    !isDomain(domain, {
      local,
      wildcard:
        (values.challengeType ?? saved.challengeType) === "dns-cloudflare",
    })
  ) {
    errors.domain =
      "Enter a domain name, like termix.example.com, or an IP address";
  }
  const email = text("email");
  if (email && !/^[^\s@,<>]+@[^\s@,<>]+$/.test(email)) {
    errors.email = "Enter an email address";
  }
  const directory = text("directoryUrl");
  if (directory && !isDirectoryUrl(directory)) {
    errors.directoryUrl = "Enter an https address";
  }
  const token = text("cloudflareToken");
  if (
    token &&
    !isRedactedSecret(values.cloudflareToken) &&
    !/^[\x21-\x7e]+$/.test(token)
  ) {
    errors.cloudflareToken = "A token can't have spaces or special characters";
  }
  return errors;
}
