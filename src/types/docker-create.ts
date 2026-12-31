// The new container form, shared by the UI (preview, checks) and the backend
// (the command it runs). No imports beyond shell quoting, so both can use it.
import { shellQuote } from "./shell-quote.js";

export const RESTART_POLICIES = [
  "no",
  "unless-stopped",
  "always",
  "on-failure",
] as const;
export type RestartPolicy = (typeof RESTART_POLICIES)[number];

export interface PortMapping {
  ip?: string;
  /** Empty picks a random free port. */
  host: string;
  container: string;
  protocol: "tcp" | "udp";
}

export interface MountEntry {
  /** An absolute host path, a volume name, or empty for an unnamed volume. */
  source: string;
  target: string;
  readOnly?: boolean;
}

export interface KeyValue {
  key: string;
  value: string;
}

export interface ContainerSpec {
  name: string;
  image: string;
  ports: PortMapping[];
  mounts: MountEntry[];
  env: KeyValue[];
  network: string;
  restart: RestartPolicy;
  command: string;
  user: string;
  memory: string;
  cpus: string;
  labels: KeyValue[];
  privileged: boolean;
}

/** What an image asks for, to prefill the form. */
export interface ImageDefaults {
  present: boolean;
  ports: { container: string; protocol: "tcp" | "udp" }[];
  volumes: string[];
  env: KeyValue[];
  command: string;
  user: string;
  /** What else the image sets, to tell it from a container's own settings. */
  start?: {
    entrypoint: string[] | null;
    workingDir: string;
    healthcheck: unknown;
    labels: Record<string, string>;
  };
}

type SpecField =
  | "name"
  | "image"
  | "port"
  | "mountSource"
  | "mountTarget"
  | "envKey"
  | "envValue"
  | "network"
  | "command"
  | "user"
  | "memory"
  | "cpus"
  | "labelKey"
  | "labelValue";

export interface SpecProblem {
  field: SpecField;
  value: string;
}

const CONTAINER_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/;
export const IMAGE_REF_RE = /^[a-zA-Z0-9][a-zA-Z0-9._\-/:@]{0,254}$/;
const IP_RE = /^[0-9a-fA-F:.]{2,45}$/;
const VOLUME_RE = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,254}$/;
const PATH_RE = /^\/[^:\r\n\0]*$/;
const ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_.-]*$/;
const LABEL_KEY_RE = /^[A-Za-z0-9][A-Za-z0-9_./-]*$/;
const USER_RE = /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*(:[a-zA-Z0-9_][a-zA-Z0-9_.-]*)?$/;
const MEMORY_RE = /^\d+(\.\d+)?[bkmgBKMG]?$/;
const CPUS_RE = /^\d+(\.\d+)?$/;
const ONE_LINE_RE = /^[^\r\n\0]*$/;

export function emptySpec(): ContainerSpec {
  return {
    name: "",
    image: "",
    ports: [],
    mounts: [],
    env: [],
    network: "",
    restart: "unless-stopped",
    command: "",
    user: "",
    memory: "",
    cpus: "",
    labels: [],
    privileged: false,
  };
}

const text = (value: unknown) =>
  typeof value === "string" ? value.trim() : "";
const list = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value)
    ? value.filter(
        (item): item is Record<string, unknown> =>
          !!item && typeof item === "object",
      )
    : [];
const pairs = (value: unknown): KeyValue[] =>
  list(value)
    .map((item) => ({
      key: text(item.key),
      value: typeof item.value === "string" ? item.value : "",
    }))
    .filter((item) => item.key || item.value);

/** A spec from a request body. Unknown fields are dropped. */
export function parseSpec(body: unknown): ContainerSpec {
  const source = (body && typeof body === "object" ? body : {}) as Record<
    string,
    unknown
  >;
  const restart = RESTART_POLICIES.find((value) => value === source.restart);
  return {
    name: text(source.name),
    image: text(source.image),
    ports: list(source.ports)
      .map((item): PortMapping => ({
        ...(text(item.ip) ? { ip: text(item.ip) } : {}),
        host: text(item.host),
        container: text(item.container),
        protocol: item.protocol === "udp" ? "udp" : "tcp",
      }))
      .filter((item) => item.host || item.container),
    mounts: list(source.mounts)
      .map((item) => ({
        source: text(item.source),
        target: text(item.target),
        readOnly: item.readOnly === true,
      }))
      .filter((item) => item.source || item.target),
    env: pairs(source.env),
    network: text(source.network),
    restart: restart ?? "no",
    command: text(source.command),
    user: text(source.user),
    memory: text(source.memory),
    cpus: text(source.cpus),
    labels: pairs(source.labels),
    privileged: source.privileged === true,
  };
}

const isPort = (value: string) =>
  /^\d{1,5}$/.test(value) && Number(value) >= 1 && Number(value) <= 65535;

/**
 * Splits a command line into its arguments, with shell quoting and
 * backslashes but no expansion. Null when a quote is left open.
 */
export function splitCommand(command: string): string[] | null {
  const args: string[] = [];
  let current = "";
  let started = false;
  let quote = "";
  for (let i = 0; i < command.length; i++) {
    const char = command[i];
    if (quote) {
      if (char === quote) quote = "";
      else if (
        quote === '"' &&
        char === "\\" &&
        '"\\$`'.includes(command[i + 1] ?? "x")
      ) {
        current += command[++i];
      } else current += char;
    } else if (char === "'" || char === '"') {
      quote = char;
      started = true;
    } else if (char === "\\" && i + 1 < command.length) {
      current += command[++i];
      started = true;
    } else if (/\s/.test(char)) {
      if (started) args.push(current);
      current = "";
      started = false;
    } else {
      current += char;
      started = true;
    }
  }
  if (quote) return null;
  if (started) args.push(current);
  return args;
}

/** The first thing wrong with a spec, or null. */
type Refuse = (field: SpecField, value: string) => SpecProblem;

function portProblem(ports: PortMapping[], bad: Refuse): SpecProblem | null {
  for (const port of ports) {
    const shown = `${port.host}:${port.container}`;
    if (!isPort(port.container)) return bad("port", shown);
    if (port.host && !isPort(port.host)) return bad("port", shown);
    if (port.ip && !IP_RE.test(port.ip)) return bad("port", port.ip);
  }
  return null;
}

function mountProblem(mounts: MountEntry[], bad: Refuse): SpecProblem | null {
  for (const { source, target } of mounts) {
    if (!PATH_RE.test(target)) return bad("mountTarget", target);
    const rule = source.startsWith("/") ? PATH_RE : VOLUME_RE;
    if (source && !rule.test(source)) return bad("mountSource", source);
  }
  return null;
}

function pairProblem(
  { env, labels }: ContainerSpec,
  bad: Refuse,
): SpecProblem | null {
  for (const { key, value } of env) {
    if (!ENV_KEY_RE.test(key)) return bad("envKey", key);
    if (!ONE_LINE_RE.test(value)) return bad("envValue", key);
  }
  for (const { key, value } of labels) {
    if (!LABEL_KEY_RE.test(key)) return bad("labelKey", key);
    if (!ONE_LINE_RE.test(value)) return bad("labelValue", key);
  }
  return null;
}

/** The single value settings, checked after the lists. */
function settingProblem(spec: ContainerSpec, bad: Refuse): SpecProblem | null {
  if (spec.network && !CONTAINER_NAME_RE.test(spec.network)) {
    return bad("network", spec.network);
  }
  if (!ONE_LINE_RE.test(spec.command) || splitCommand(spec.command) === null) {
    return bad("command", spec.command);
  }
  if (spec.user && !USER_RE.test(spec.user)) return bad("user", spec.user);
  if (spec.memory && !MEMORY_RE.test(spec.memory)) {
    return bad("memory", spec.memory);
  }
  if (spec.cpus && (!CPUS_RE.test(spec.cpus) || Number(spec.cpus) <= 0)) {
    return bad("cpus", spec.cpus);
  }
  return null;
}

export function specProblem(spec: ContainerSpec): SpecProblem | null {
  const bad: Refuse = (field, value) => ({ field, value });
  if (spec.name && !CONTAINER_NAME_RE.test(spec.name)) {
    return bad("name", spec.name);
  }
  if (!IMAGE_REF_RE.test(spec.image)) return bad("image", spec.image);
  return (
    portProblem(spec.ports, bad) ??
    mountProblem(spec.mounts, bad) ??
    pairProblem(spec, bad) ??
    settingProblem(spec, bad)
  );
}

export type SpecWarning = "privileged" | "hostNetwork" | "socket" | "hostRoot";

/** Settings that give the container control of the host. */
export function specWarnings(spec: ContainerSpec): SpecWarning[] {
  const warnings: SpecWarning[] = [];
  if (spec.privileged) warnings.push("privileged");
  if (spec.network === "host") warnings.push("hostNetwork");
  if (
    spec.mounts.some((mount) =>
      /(docker|podman)\.sock\/?$|^\/(var\/)?run\/?$/.test(mount.source),
    )
  ) {
    warnings.push("socket");
  }
  if (spec.mounts.some((mount) => mount.source === "/")) {
    warnings.push("hostRoot");
  }
  return warnings;
}

function portFlag(port: PortMapping): string {
  const ip = port.ip?.includes(":") ? `[${port.ip}]` : port.ip;
  const host = ip ? `${ip}:${port.host}` : port.host;
  const udp = port.protocol === "udp" ? "/udp" : "";
  return `${host ? `${host}:` : ""}${port.container}${udp}`;
}

function mountFlag(mount: MountEntry): string {
  if (!mount.source) return mount.target;
  return `${mount.source}:${mount.target}${mount.readOnly ? ":ro" : ""}`;
}

/**
 * The arguments of `run` or `create` after the verb, unquoted. With
 * `envFile`, env values go in that file and never in the arguments.
 */
export function containerArgs(spec: ContainerSpec, envFile?: string): string[] {
  const args: string[] = [];
  if (spec.name) args.push("--name", spec.name);
  if (spec.restart !== "no") args.push("--restart", spec.restart);
  for (const port of spec.ports) args.push("-p", portFlag(port));
  for (const mount of spec.mounts) args.push("-v", mountFlag(mount));
  if (spec.network) args.push("--network", spec.network);
  if (spec.user) args.push("--user", spec.user);
  if (spec.memory) args.push("--memory", spec.memory);
  if (spec.cpus) args.push("--cpus", spec.cpus);
  for (const label of spec.labels) {
    args.push("--label", `${label.key}=${label.value}`);
  }
  if (spec.privileged) args.push("--privileged");
  if (spec.env.length > 0) {
    if (envFile !== undefined) args.push("--env-file", envFile);
    else {
      for (const env of spec.env) args.push("-e", `${env.key}=${env.value}`);
    }
  }
  args.push(spec.image, ...(splitCommand(spec.command) ?? []));
  return args;
}

/** The env file of a spec: one KEY=value per line, taken as written. */
export function envFileText(spec: ContainerSpec): string {
  return spec.env.map((env) => `${env.key}=${env.value}\n`).join("");
}

const PLAIN_ARG_RE = /^[A-Za-z0-9_./:=@,-]+$/;
const shellArg = (arg: string) =>
  PLAIN_ARG_RE.test(arg) ? arg : shellQuote(arg);

/** The command a person would type, shown before creating. */
export function runCommandText(
  spec: ContainerSpec,
  runtime = "docker",
  start = true,
): string {
  const verb = start ? "run -d" : "create";
  const lines = [`${runtime} ${verb}`];
  const args = containerArgs(spec);
  const imageAt = args.length - 1 - (splitCommand(spec.command) ?? []).length;
  for (let i = 0; i < imageAt; i++) {
    const takesValue = args[i] !== "--privileged";
    lines.push(
      takesValue ? `${args[i]} ${shellArg(args[++i])}` : shellArg(args[i]),
    );
  }
  lines.push(args.slice(imageAt).map(shellArg).join(" "));
  return lines.join(" \\\n  ");
}

// Compose reads $ as a variable, so a literal one is doubled.
const yaml = (value: string) => JSON.stringify(value.replace(/\$/g, "$$$$"));

function serviceName(spec: ContainerSpec): string {
  const fromImage = spec.image.split("@")[0].split("/").pop() ?? "";
  const name = spec.name || fromImage.split(":")[0];
  return CONTAINER_NAME_RE.test(name) ? name.toLowerCase() : "app";
}

/** The same container as a compose file. */
export function composeText(spec: ContainerSpec): string {
  const out = [
    "services:",
    `  ${serviceName(spec)}:`,
    `    image: ${yaml(spec.image)}`,
  ];
  const listOf = (key: string, values: string[]) => {
    if (values.length === 0) return;
    out.push(`    ${key}:`, ...values.map((value) => `      - ${yaml(value)}`));
  };
  const mapOf = (key: string, values: KeyValue[]) => {
    if (values.length === 0) return;
    out.push(
      `    ${key}:`,
      ...values.map((item) => `      ${yaml(item.key)}: ${yaml(item.value)}`),
    );
  };
  if (spec.name) out.push(`    container_name: ${yaml(spec.name)}`);
  if (spec.restart !== "no") out.push(`    restart: ${yaml(spec.restart)}`);
  listOf("ports", spec.ports.map(portFlag));
  listOf("volumes", spec.mounts.map(mountFlag));
  mapOf("environment", spec.env);
  const builtIn = ["host", "none", "bridge"].includes(spec.network);
  if (spec.network && builtIn) {
    out.push(`    network_mode: ${yaml(spec.network)}`);
  } else if (spec.network) {
    listOf("networks", [spec.network]);
  }
  if (spec.user) out.push(`    user: ${yaml(spec.user)}`);
  if (spec.memory) out.push(`    mem_limit: ${yaml(spec.memory)}`);
  if (spec.cpus) out.push(`    cpus: ${spec.cpus}`);
  mapOf("labels", spec.labels);
  if (spec.privileged) out.push("    privileged: true");
  listOf("command", splitCommand(spec.command) ?? []);

  const volumes = [
    ...new Set(
      spec.mounts
        .map((mount) => mount.source)
        .filter((source) => source && !source.startsWith("/")),
    ),
  ];
  if (volumes.length > 0) {
    out.push("volumes:");
    for (const volume of volumes) {
      // Keeps the volume's own name instead of prefixing the project's.
      out.push(`  ${yaml(volume)}:`, `    name: ${yaml(volume)}`);
    }
  }
  if (spec.network && !builtIn) {
    out.push("networks:", `  ${yaml(spec.network)}:`, "    external: true");
  }
  return `${out.join("\n")}\n`;
}

/** KEY=value lines of a pasted .env file, quotes and comments removed. */
export function parseEnvText(source: string): KeyValue[] {
  const out: KeyValue[] = [];
  for (const line of source.split(/\r?\n/)) {
    const trimmed = line.trim().replace(/^export\s+/, "");
    if (!trimmed || trimmed.startsWith("#")) continue;
    const at = trimmed.indexOf("=");
    if (at < 1) continue;
    const key = trimmed.slice(0, at).trim();
    let value = trimmed.slice(at + 1).trim();
    const quoted = /^(["'])(.*)\1(\s+#.*)?$/.exec(value);
    if (quoted) {
      value = quoted[2];
      if (quoted[1] === '"') value = value.replace(/\\(["\\])/g, "$1");
    } else {
      value = value.replace(/(^|\s)#.*$/, "").trim();
    }
    out.push({ key, value });
  }
  return out;
}
