import {
  emptySpec,
  type ContainerSpec,
  type ImageDefaults,
  type MountEntry,
  type PortMapping,
} from "@/types/docker-create";

/** A form row. fromImage rows are replaced when another image is read. */
export type Row<T> = T & { id: number; fromImage?: boolean };

export interface CreateForm extends Omit<
  ContainerSpec,
  "ports" | "mounts" | "env" | "labels"
> {
  ports: Row<PortMapping>[];
  mounts: Row<MountEntry>[];
  env: Row<{ key: string; value: string }>[];
  labels: Row<{ key: string; value: string }>[];
}

let nextId = 0;
export const row = <T>(values: T, fromImage = false): Row<T> => ({
  ...values,
  id: ++nextId,
  ...(fromImage ? { fromImage: true } : {}),
});

export function emptyForm(image = ""): CreateForm {
  return { ...emptySpec(), image, ports: [], mounts: [], env: [], labels: [] };
}

// The shell sets these, so a form row would only pin them.
const SHELL_ENV = new Set(["PATH", "HOSTNAME", "HOME"]);

/** Fills the form from an image, keeping what the user added or changed. */
export function prefill(form: CreateForm, image: ImageDefaults): CreateForm {
  const ports = form.ports.filter((item) => !item.fromImage);
  const mounts = form.mounts.filter((item) => !item.fromImage);
  const env = form.env.filter((item) => !item.fromImage);
  for (const port of image.ports) {
    if (
      ports.some(
        (item) =>
          item.container === port.container && item.protocol === port.protocol,
      )
    ) {
      continue;
    }
    ports.push(row({ ...port, host: port.container }, true));
  }
  for (const target of image.volumes) {
    if (mounts.some((item) => item.target === target)) continue;
    mounts.push(row({ source: "", target, readOnly: false }, true));
  }
  for (const entry of image.env) {
    if (SHELL_ENV.has(entry.key)) continue;
    if (env.some((item) => item.key === entry.key)) continue;
    env.push(row(entry, true));
  }
  return { ...form, ports, mounts, env };
}

/** Sets or adds env rows from a pasted .env file. */
export function mergeEnv(
  env: CreateForm["env"],
  pasted: { key: string; value: string }[],
): CreateForm["env"] {
  const out = env.filter((item) => item.key || item.value);
  for (const entry of pasted) {
    const at = out.findIndex((item) => item.key === entry.key);
    if (at < 0) out.push(row(entry));
    else out[at] = { ...out[at], value: entry.value, fromImage: false };
  }
  return out;
}

const clean = <T extends object>(item: Row<T>): T => {
  const { id: _id, fromImage: _fromImage, ...rest } = item;
  return rest as unknown as T;
};

/**
 * The container the form asks for. What the image already does on its own
 * is left out, so a newer image can still change it.
 */
export function toSpec(
  form: CreateForm,
  image: ImageDefaults | null,
): ContainerSpec {
  const defaults = new Map(
    image?.env.map((item) => [item.key, item.value]) ?? [],
  );
  const volumes = new Set(image?.volumes ?? []);
  return {
    ...form,
    name: form.name.trim(),
    image: form.image.trim(),
    command: form.command.trim(),
    user: form.user.trim(),
    memory: form.memory.trim(),
    cpus: form.cpus.trim(),
    ports: form.ports
      .map((item) => {
        const port = clean<PortMapping>(item);
        return {
          ...port,
          host: port.host.trim(),
          container: port.container.trim(),
        };
      })
      .filter((item) => item.host || item.container),
    mounts: form.mounts
      .map((item) => {
        const mount = clean<MountEntry>(item);
        return {
          ...mount,
          source: mount.source.trim(),
          target: mount.target.trim(),
        };
      })
      .filter(
        (item) =>
          (item.source || item.target) &&
          !(!item.source && volumes.has(item.target)),
      ),
    env: form.env
      .map((item) => ({ key: item.key.trim(), value: item.value }))
      .filter(
        (item) =>
          (item.key || item.value) && defaults.get(item.key) !== item.value,
      ),
    labels: form.labels
      .map((item) => ({ key: item.key.trim(), value: item.value }))
      .filter((item) => item.key || item.value),
  };
}
