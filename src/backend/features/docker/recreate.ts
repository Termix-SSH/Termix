// Makes a container again with the same settings and another image.
import { engineCall } from "./engine-api.js";
import { getErrorMessage } from "../../utils/error-message.js";
import type { DockerSession } from "./sessions.js";

type Json = Record<string, unknown>;

export interface ContainerInspect {
  Id: string;
  Name?: string;
  Image: string;
  State?: { Running?: boolean };
  Config: Json;
  HostConfig: Json;
  NetworkSettings?: { Networks?: Record<string, Json> };
  Mounts?: Array<{
    Type?: string;
    Name?: string;
    Destination?: string;
    RW?: boolean;
  }>;
}

const same = (a: unknown, b: unknown) =>
  JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const record = (value: unknown): Json =>
  value && typeof value === "object" ? (value as Json) : {};
const listOf = (value: unknown): string[] =>
  Array.isArray(value) ? (value as string[]) : [];

/** Drops the entries of `value` the image already sets the same way. */
function without(value: unknown, image: unknown): Json {
  const defaults = record(image);
  return Object.fromEntries(
    Object.entries(record(value)).filter(
      ([key, entry]) => !(key in defaults) || !same(entry, defaults[key]),
    ),
  );
}

/** Volumes the container holds that nothing in its settings names. */
function unnamedVolumes(old: ContainerInspect): string[] {
  const named = new Set<string>();
  for (const bind of listOf(old.HostConfig.Binds)) {
    named.add(bind.split(":")[1] ?? "");
  }
  const mounts = Array.isArray(old.HostConfig.Mounts)
    ? (old.HostConfig.Mounts as Json[])
    : [];
  for (const mount of mounts) {
    if (mount.Source) named.add(String(mount.Target));
  }
  return (old.Mounts ?? [])
    .filter(
      (mount) =>
        mount.Type === "volume" &&
        mount.Name &&
        mount.Destination &&
        !named.has(mount.Destination),
    )
    .map(
      (mount) =>
        `${mount.Name}:${mount.Destination}${mount.RW === false ? ":ro" : ""}`,
    );
}

function endpoint(settings: Json, shortId: string): Json {
  const aliases = listOf(settings.Aliases).filter((name) => name !== shortId);
  return {
    ...(settings.IPAMConfig ? { IPAMConfig: settings.IPAMConfig } : {}),
    ...(listOf(settings.Links).length ? { Links: settings.Links } : {}),
    ...(settings.DriverOpts ? { DriverOpts: settings.DriverOpts } : {}),
    ...(aliases.length ? { Aliases: aliases } : {}),
  };
}

/**
 * The create request for a container like `old`. What only came from its
 * image is left out, so the other image brings its own.
 */
export function recreateRequest(
  old: ContainerInspect,
  imageConfig: Json,
  image: string,
): { body: Json; networks: { name: string; endpoint: Json }[] } {
  const config: Json = { ...old.Config };
  const shortId = old.Id.slice(0, 12);

  const imageEnv = new Set(listOf(imageConfig.Env));
  config.Env = listOf(config.Env).filter((entry) => !imageEnv.has(entry));
  if (same(config.Entrypoint, imageConfig.Entrypoint)) {
    if (same(config.Cmd, imageConfig.Cmd)) delete config.Cmd;
    delete config.Entrypoint;
  }
  for (const key of ["WorkingDir", "User", "Healthcheck", "StopSignal"]) {
    if (same(config[key], imageConfig[key])) delete config[key];
  }
  config.Labels = without(config.Labels, imageConfig.Labels);
  config.ExposedPorts = without(config.ExposedPorts, imageConfig.ExposedPorts);
  config.Volumes = without(config.Volumes, imageConfig.Volumes);
  if (config.Hostname === shortId) delete config.Hostname;
  delete config.MacAddress;
  config.Image = image;

  const host: Json = { ...old.HostConfig };
  // Podman reports a CPU limit both ways and then refuses to get both.
  if (Number(host.NanoCpus) > 0) {
    delete host.CpuPeriod;
    delete host.CpuQuota;
  }
  const extra = unnamedVolumes(old);
  if (extra.length > 0) {
    host.Binds = [...listOf(host.Binds), ...extra];
    const covered = new Set(extra.map((bind) => bind.split(":")[1]));
    if (Array.isArray(host.Mounts)) {
      host.Mounts = (host.Mounts as Json[]).filter(
        (mount) => !covered.has(String(mount.Target)),
      );
    }
    for (const path of covered) delete (config.Volumes as Json)[path];
  }

  const mode = String(host.NetworkMode ?? "");
  const shared =
    mode === "host" || mode === "none" || mode.startsWith("container:");
  const attached = shared
    ? []
    : Object.entries(old.NetworkSettings?.Networks ?? {}).map(
        ([name, settings]) => ({
          name,
          endpoint: endpoint(settings, shortId),
        }),
      );
  const primary =
    attached.find((network) => network.name === mode) ?? attached[0];
  return {
    body: {
      ...config,
      HostConfig: host,
      ...(primary
        ? {
            NetworkingConfig: {
              EndpointsConfig: { [primary.name]: primary.endpoint },
            },
          }
        : {}),
    },
    networks: attached.filter((network) => network !== primary),
  };
}

type Session = Pick<DockerSession, "client" | "cli">;

const path = (value: string) => encodeURIComponent(value);

export async function inspectContainer(
  session: Session,
  id: string,
): Promise<ContainerInspect> {
  return (await engineCall(
    session,
    "GET",
    `/containers/${path(id)}/json`,
  )) as ContainerInspect;
}

export async function imageConfigOf(
  session: Session,
  imageId: string,
): Promise<Json> {
  const image = (await engineCall(
    session,
    "GET",
    `/images/${path(imageId)}/json`,
  )) as Json;
  return record(image.Config);
}

/**
 * Puts the old container back after a failed swap. Each step runs even when
 * the one before it failed, and says whether the old one is as it was.
 */
async function putBack(
  session: Session,
  old: ContainerInspect,
  name: string,
  created: string,
  renamed: boolean,
): Promise<boolean> {
  const tried = (method: string, at: string) =>
    engineCall(session, method, at).then(
      () => true,
      () => false,
    );
  if (created) await tried("DELETE", `/containers/${created}?force=true`);
  const named =
    !renamed ||
    (await tried(
      "POST",
      `/containers/${path(old.Id)}/rename?name=${path(name)}`,
    ));
  const started =
    !old.State?.Running ||
    (await tried("POST", `/containers/${path(old.Id)}/start`));
  return named && started;
}

/**
 * Stops the container, makes its replacement under the same name and removes
 * the old one. If anything fails the old one is put back as it was.
 */
export async function recreateContainer(
  session: Session,
  name: string,
  request: ReturnType<typeof recreateRequest>,
  start: boolean,
): Promise<string> {
  const current = await inspectContainer(session, name);
  if (current.HostConfig.AutoRemove) {
    throw new Error(
      "This container is removed when it stops (--rm), so it can't be made again",
    );
  }
  // The id keeps an earlier leftover from taking the name.
  const spare = `${name}-termix-old-${current.Id.slice(0, 6)}`;
  const running = start || current.State?.Running === true;
  await engineCall(session, "POST", `/containers/${path(current.Id)}/stop`);
  let renamed = false;
  let created = "";
  try {
    await engineCall(
      session,
      "POST",
      `/containers/${path(current.Id)}/rename?name=${path(spare)}`,
    );
    renamed = true;
    const made = (await engineCall(
      session,
      "POST",
      `/containers/create?name=${path(name)}`,
      request.body,
    )) as { Id: string };
    created = made.Id;
    for (const network of request.networks) {
      await engineCall(
        session,
        "POST",
        `/networks/${path(network.name)}/connect`,
        { Container: created, EndpointConfig: network.endpoint },
      );
    }
    if (running) {
      await engineCall(session, "POST", `/containers/${created}/start`);
    }
  } catch (error) {
    if (await putBack(session, current, name, created, renamed)) throw error;
    throw new Error(
      `${getErrorMessage(error)}. The old container could not be put back, look for ${renamed ? spare : name} on the host.`,
      { cause: error },
    );
  }
  // Without v=true, so no volume goes with it. The new one is already in
  // place, so an old one that stays behind does not fail the update.
  await engineCall(session, "DELETE", `/containers/${path(current.Id)}`).catch(
    () => null,
  );
  return created;
}
