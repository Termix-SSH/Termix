// Reads a container's inspect output: the rows of its Details tab, and the
// form that makes another one like it.
import {
  emptySpec,
  RESTART_POLICIES,
  type ImageDefaults,
  type KeyValue,
  type MountEntry,
  type PortMapping,
} from "@/types/docker-create";
import { shellQuote } from "@/types/shell-quote";
import { row, type CreateForm } from "../create/create-form";
import type { ContainerDetails } from "../types";

/** Compose adds these, and a copy with them would count as part of the stack. */
const COMPOSE_LABEL = /^(com\.docker\.compose|io\.podman\.compose)\./;
const PLAIN_ARG = /^[A-Za-z0-9_./:=@,-]+$/;

export const splitEnv = (env: string[] | null | undefined): KeyValue[] =>
  (env ?? []).map((item) => {
    const at = item.indexOf("=");
    return at < 0
      ? { key: item, value: "" }
      : { key: item.slice(0, at), value: item.slice(at + 1) };
  });

export const commandLine = (args: string[] | null | undefined): string =>
  (args ?? [])
    .map((arg) => (PLAIN_ARG.test(arg) ? arg : shellQuote(arg)))
    .join(" ");

/** The ports published on the host, in the way they were asked for. */
export function publishedPorts(details: ContainerDetails): PortMapping[] {
  return Object.entries(details.HostConfig?.PortBindings ?? {}).flatMap(
    ([key, bindings]) => {
      const [container, protocol] = key.split("/");
      const type = protocol === "udp" ? ("udp" as const) : ("tcp" as const);
      return (bindings ?? []).map((binding) => ({
        ...(binding.HostIp &&
        binding.HostIp !== "0.0.0.0" &&
        binding.HostIp !== "::"
          ? { ip: binding.HostIp }
          : {}),
        host: binding.HostPort ?? "",
        container,
        protocol: type,
      }));
    },
  );
}

/** Docker names a volume nobody named with 64 hex characters. */
const isUnnamed = (name: string | undefined) =>
  /^[0-9a-f]{64}$/.test(name ?? "");

function mountsOf(details: ContainerDetails): MountEntry[] {
  return (details.Mounts ?? []).flatMap((mount) => {
    if (!mount.Destination) return [];
    if (mount.Type !== "volume" && mount.Type !== "bind") return [];
    const source = mount.Type === "volume" ? mount.Name : mount.Source;
    return [
      {
        // A copy gets its own unnamed volume, not the data of the first one.
        source:
          mount.Type === "volume" && isUnnamed(source) ? "" : (source ?? ""),
        target: mount.Destination,
        readOnly: mount.RW === false,
      },
    ];
  });
}

function memoryText(bytes: number | undefined): string {
  if (!bytes) return "";
  for (const [unit, size] of [
    ["g", 1024 ** 3],
    ["m", 1024 ** 2],
    ["k", 1024],
  ] as const) {
    if (bytes % size === 0) return `${bytes / size}${unit}`;
  }
  return String(bytes);
}

const filled = (value: unknown) =>
  Array.isArray(value)
    ? value.length > 0
    : value && typeof value === "object"
      ? Object.keys(value).length > 0
      : !!value;
const same = (a: unknown, b: unknown) =>
  JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** What the form has no field for, by the name of its flag. */
function leftOut(details: ContainerDetails, image: ImageDefaults): string[] {
  const host = (details.HostConfig ?? {}) as Record<string, unknown>;
  const flags: [string, unknown][] = [
    ["--cap-add", host.CapAdd],
    ["--cap-drop", host.CapDrop],
    ["--device", host.Devices],
    ["--gpus", host.DeviceRequests],
    ["--add-host", host.ExtraHosts],
    ["--dns", host.Dns],
    ["--security-opt", host.SecurityOpt],
    ["--tmpfs", host.Tmpfs],
    ["--sysctl", host.Sysctls],
    ["--ulimit", host.Ulimits],
    ["--pid", host.PidMode],
    ["--read-only", host.ReadonlyRootfs],
    ["--rm", host.AutoRemove],
    [
      "--shm-size",
      host.ShmSize && host.ShmSize !== 64 * 1024 ** 2 ? host.ShmSize : null,
    ],
  ];
  if (image.start) {
    const config = details.Config ?? {};
    const { entrypoint, workingDir, healthcheck } = image.start;
    if (!same(config.Entrypoint, entrypoint))
      flags.push(["--entrypoint", true]);
    if ((config.WorkingDir ?? "") !== workingDir) {
      flags.push(["--workdir", true]);
    }
    if (!same(config.Healthcheck, healthcheck)) {
      flags.push(["--health-cmd", true]);
    }
  }
  const mode = details.HostConfig?.NetworkMode ?? "";
  const networks = Object.keys(details.NetworkSettings?.Networks ?? {});
  if (mode.startsWith("container:") || networks.length > 1) {
    flags.push(["--network", true]);
  }
  return flags.flatMap(([flag, value]) => (filled(value) ? [flag] : []));
}

/**
 * The form of a new container with the settings of this one. What the image
 * sets on its own stays out, and `leftOut` names what the form can't hold.
 */
export function copyForm(
  details: ContainerDetails,
  image: ImageDefaults,
): { form: CreateForm; leftOut: string[] } {
  const config = details.Config ?? {};
  const host = details.HostConfig ?? {};
  const mode = host.NetworkMode ?? "";
  const command = commandLine(config.Cmd);
  const restart = RESTART_POLICIES.find(
    (value) => value === host.RestartPolicy?.Name,
  );
  const imageEnv = new Set(
    image.env.map((item) => `${item.key}=${item.value}`),
  );
  const imageLabels = image.start?.labels ?? {};
  return {
    form: {
      ...emptySpec(),
      name: `${(details.Name ?? "").replace(/^\//, "")}-copy`,
      image: config.Image ?? "",
      restart: restart ?? "no",
      network:
        ["", "default", "bridge"].includes(mode) ||
        mode.startsWith("container:")
          ? ""
          : mode,
      command: command === image.command ? "" : command,
      user: config.User === image.user ? "" : (config.User ?? ""),
      memory: memoryText(host.Memory),
      cpus: host.NanoCpus ? String(host.NanoCpus / 1e9) : "",
      privileged: host.Privileged === true,
      ports: publishedPorts(details).map((port) => row(port)),
      mounts: mountsOf(details).map((mount) => row(mount)),
      env: splitEnv(config.Env)
        .filter((item) => !imageEnv.has(`${item.key}=${item.value}`))
        .map((item) => row(item)),
      labels: Object.entries(config.Labels ?? {})
        .filter(
          ([key, value]) =>
            !COMPOSE_LABEL.test(key) && imageLabels[key] !== value,
        )
        .map(([key, value]) => row({ key, value })),
    },
    leftOut: leftOut(details, image),
  };
}
