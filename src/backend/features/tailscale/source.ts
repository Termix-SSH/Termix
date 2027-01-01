/** Tailnet devices as a host source. The shared engine does the importing. */

import type {
  ListInput,
  SourceMachine,
  SourceMachines,
  SourceType,
} from "../../hosts/sources/types.js";
import type { SourceField } from "../../../types/host-sources.js";
import { parseAllowlist } from "../secret-sources/egress.js";
import type { FeatureContext } from "../types.js";
import {
  headscaleDevices,
  headscaleUrl,
  tailscaleDevices,
  type Device,
} from "./devices.js";
import { AUTH_TYPE } from "./provider.js";

/** Systems with nothing to connect to. */
const NO_LOGIN = new Set([
  "android",
  "ios",
  "ipados",
  "tvos",
  "visionos",
  "watchos",
]);

type SourceContext = Pick<
  FeatureContext,
  "fetch" | "hosts" | "rbac" | "settings"
>;

const text = (value: unknown) =>
  typeof value === "string" ? value.trim() : "";

function toMachine(
  type: string,
  device: Device,
  config: Record<string, unknown>,
): SourceMachine {
  const os = device.os.toLowerCase();
  const ips = [
    ...device.addresses.filter((address) => !address.includes(":")),
    ...device.addresses.filter((address) => address.includes(":")),
  ];
  const names = device.dnsName ? [device.dnsName] : [];
  return {
    id: device.id,
    name: device.name,
    addresses:
      config.address === "name" ? [...names, ...ips] : [...ips, ...names],
    system: os === "windows" ? "windows" : os === "linux" ? "linux" : null,
    state: device.online ? "online" : "offline",
    tags: [
      type,
      ...(os ? [os] : []),
      ...device.tags.map((tag) => tag.replace(/^tag:/, "")),
    ],
    ...(device.tailscaleSsh && config.ssh !== "off"
      ? { login: AUTH_TYPE }
      : {}),
    ...(NO_LOGIN.has(os) || !device.approved ? { optional: true } : {}),
  };
}

/**
 * The private addresses a source may reach: the ones on the admin's list,
 * and its own server when an admin made the source. Anyone else could
 * otherwise aim Termix at the network it runs in.
 */
async function privateHosts(
  ctx: SourceContext,
  userId: string,
  url: URL,
): Promise<string[]> {
  if (await ctx.rbac.hasFor(userId, "admin.plugins.manage")) {
    return [url.hostname];
  }
  return parseAllowlist((await ctx.settings.get<string>("privateHosts")) ?? "");
}

export type TailnetType = "tailscale" | "headscale";

type ReadInput = Pick<ListInput, "userId" | "config" | "secrets" | "signal">;

/** The devices of one source, as the tailnet's own API lists them. */
export async function tailnetDevices(
  ctx: SourceContext,
  type: TailnetType,
  { userId, config, secrets, signal }: ReadInput,
): Promise<Device[]> {
  const request = { fetch: ctx.fetch, key: secrets.apiKey ?? "", signal };
  if (type === "tailscale") return tailscaleDevices(request);
  const url = headscaleUrl(text(config.url));
  return headscaleDevices({
    ...request,
    url,
    allowPrivateHosts: await privateHosts(ctx, userId, url),
  });
}

const field = (
  key: string,
  options: Partial<SourceField> = {},
): SourceField => ({
  key,
  kind: "text",
  labelKey: `features.tailscale.fields.${key}`,
  hintKey: `features.tailscale.hints.${key}`,
  ...options,
});

const choice = (key: string, values: string[]) =>
  field(key, {
    kind: "select",
    default: values[0],
    advanced: true,
    options: values.map((value) => ({
      value,
      labelKey: `features.tailscale.options.${key}.${value}`,
    })),
  });

function sourceOf(
  ctx: SourceContext,
  id: "tailscale" | "headscale",
  fields: SourceField[],
  read: (input: ListInput) => Promise<{ devices: Device[]; scope: string }>,
): SourceType {
  return {
    id,
    featureId: "tailscale",
    nameKey: `features.tailscale.sources.${id}`,
    goneTag: `${id}-missing`,
    hosts: ctx.hosts,
    fields,
    async list(input): Promise<SourceMachines> {
      const { devices, scope } = await read(input);
      return {
        machines: devices.map((device) => toMachine(id, device, input.config)),
        scope,
      };
    },
    // Hosts 26.12 added from its device list only have the address and login.
    claim(host, { machines }) {
      if (host.authType !== AUTH_TYPE) return null;
      const ip = host.ip.trim().toLowerCase();
      const machine = machines.find(({ addresses }) =>
        addresses.some((address) => address.toLowerCase() === ip),
      );
      return machine ? { machineId: machine.id, tags: [], linked: true } : null;
    },
  };
}

export function tailscaleSource(ctx: SourceContext): SourceType {
  return sourceOf(
    ctx,
    "tailscale",
    [
      field("apiKey", { kind: "secret", required: true }),
      choice("address", ["ip", "name"]),
      choice("ssh", ["auto", "off"]),
    ],
    async (input) => ({
      devices: await tailnetDevices(ctx, "tailscale", input),
      // A device id is the same in every tailnet, so two keys can't clash.
      scope: "tailscale",
    }),
  );
}

export function headscaleSource(ctx: SourceContext): SourceType {
  return sourceOf(
    ctx,
    "headscale",
    [
      field("url", {
        required: true,
        bindsSecrets: true,
        placeholder: "https://headscale.example.com",
      }),
      field("apiKey", {
        kind: "secret",
        required: true,
        hintKey: "features.tailscale.hints.headscaleKey",
      }),
    ],
    async (input) => ({
      devices: await tailnetDevices(ctx, "headscale", input),
      // Every server counts its nodes from 1.
      scope: headscaleUrl(text(input.config.url)).href,
    }),
  );
}
