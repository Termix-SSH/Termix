import { type ContainerRuntime } from "./container-runtime.js";
import {
  cliFromSettings,
  cliPathRefused,
  sudoPasswordFor,
  type DockerCli,
} from "./docker-cli.js";
import type { FeatureContext } from "../types.js";
import type { SshConnectHost } from "../../hosts/connect/types.js";

const PLUGIN_ID = "docker";

interface DockerHostSettings {
  enabled: boolean;
  runtime: ContainerRuntime;
  /** The CLI to call, without the sudo password. */
  cli: DockerCli;
  /** A CLI path was saved but is not a plain absolute path, so it is ignored. */
  cliPathRefused: boolean;
}

export async function readDockerHostSettings(
  ctx: FeatureContext,
  hostId: number,
): Promise<DockerHostSettings> {
  const values = await ctx.settings.getAll("host", hostId);
  const cli = cliFromSettings(values);
  return {
    enabled: values.enableDocker === true,
    runtime: cli.runtime,
    cli,
    cliPathRefused: cliPathRefused(values),
  };
}

/**
 * The CLI of a host, with its sudo password when Docker runs through sudo
 * with the saved password. Pass the host when it is already resolved.
 */
export async function readDockerCli(
  ctx: FeatureContext,
  hostId: number,
  host?: SshConnectHost | null,
): Promise<DockerCli> {
  const { cli } = await readDockerHostSettings(ctx, hostId);
  return withSudoPassword(ctx, cli, hostId, host);
}

export async function withSudoPassword(
  ctx: FeatureContext,
  cli: DockerCli,
  hostId: number,
  host?: SshConnectHost | null,
): Promise<DockerCli> {
  if (cli.sudo !== "password") return cli;
  const sudoPassword = await sudoPasswordFor(ctx, hostId, host);
  return sudoPassword ? { ...cli, sudoPassword } : cli;
}

const DEFAULT_STACKS_ROOT = "/opt/stacks";
const STACKS_ROOT_RE = /^\/[A-Za-z0-9_./-]*$/;

interface StacksHostSettings {
  enabled: boolean;
  root: string;
}

/** The stacks switch and folder of a host. Off unless the host turns it on. */
export async function readStacksHostSettings(
  ctx: FeatureContext,
  hostId: number,
): Promise<StacksHostSettings> {
  const values = await ctx.settings.getAll("host", hostId);
  const raw =
    typeof values.stacksRoot === "string"
      ? values.stacksRoot.trim().replace(/\/+$/, "")
      : "";
  const safe = STACKS_ROOT_RE.test(raw) && !raw.split("/").includes("..");
  return {
    enabled: values.enableDocker === true && values.enableStacks === true,
    root: raw && safe ? raw : DEFAULT_STACKS_ROOT,
  };
}

function asObject(value: unknown): Record<string, unknown> | undefined {
  let parsed = value;
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value);
    } catch {
      return undefined;
    }
  }
  return parsed && typeof parsed === "object" && !Array.isArray(parsed)
    ? (parsed as Record<string, unknown>)
    : undefined;
}

function asBool(value: unknown): boolean | undefined {
  if (typeof value === "boolean") return value;
  if (value === 1 || value === "1" || value === "true") return true;
  if (value === 0 || value === "0" || value === "false") return false;
  return undefined;
}

/**
 * The docker host settings in an imported or created host row: the nested
 * `pluginSettings.docker` of a Termix export first, then the flat
 * `enableDocker` and `dockerConfig.runtime` hosts had before 2.9.0 (older
 * exports, proxmox guests marked as Docker hosts).
 */
export function normalizeImportedHost(
  raw: Record<string, unknown>,
): Record<string, unknown> | null {
  const nested = asObject(asObject(raw.pluginSettings)?.[PLUGIN_ID]) ?? {};
  const out: Record<string, unknown> = {};

  const enabled = asBool(
    nested.enableDocker !== undefined ? nested.enableDocker : raw.enableDocker,
  );
  if (enabled !== undefined) out.enableDocker = enabled;

  const runtime =
    nested.containerRuntime ?? asObject(raw.dockerConfig)?.runtime;
  if (runtime === "docker" || runtime === "podman") {
    out.containerRuntime = runtime;
  }
  if (typeof nested.dockerPath === "string") {
    out.dockerPath = nested.dockerPath;
  }
  if (
    nested.dockerSudo === "none" ||
    nested.dockerSudo === "password" ||
    nested.dockerSudo === "passwordless"
  ) {
    out.dockerSudo = nested.dockerSudo;
  }

  return Object.keys(out).length > 0 ? out : null;
}
