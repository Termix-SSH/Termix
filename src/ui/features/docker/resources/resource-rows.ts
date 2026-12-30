import type { DockerImage, DockerNetwork, DockerVolume } from "../types";

type Translate = (key: string) => string;

export type ResourceSection = "images" | "volumes" | "networks";

export interface Row {
  key: string;
  /** What the remove and inspect actions get. */
  target: string;
  /** Values by column id. */
  values: Record<string, string>;
  search: string;
  inUse: boolean | null;
  removable: boolean;
}

export interface Resources {
  images: DockerImage[];
  volumes: DockerVolume[];
  networks: DockerNetwork[];
}

export const COLUMN_IDS: Record<ResourceSection, string[]> = {
  images: ["repository", "tag", "id", "size", "created"],
  volumes: ["name", "driver", "mountpoint"],
  networks: ["name", "driver", "id"],
};

function imageRow(image: DockerImage, t: Translate): Row {
  const named = image.repository && image.repository !== "<none>";
  const label = named
    ? `${image.repository}:${image.tag}`
    : image.id.slice(0, 12);
  return {
    key: image.id + label,
    target: named && image.tag !== "<none>" ? label : image.id.slice(0, 12),
    values: {
      repository: named ? image.repository : t("docker.resources.untagged"),
      tag: image.tag,
      id: image.id.slice(0, 12),
      size: image.size,
      created: image.created,
    },
    search: `${image.repository} ${image.tag} ${image.id}`,
    inUse: image.inUse,
    removable: true,
  };
}

export function resourceRows(
  section: ResourceSection,
  { images, volumes, networks }: Resources,
  t: Translate,
): Row[] {
  if (section === "images") return images.map((image) => imageRow(image, t));
  if (section === "volumes") {
    return volumes.map((volume) => ({
      key: volume.name,
      target: volume.name,
      values: {
        name: volume.name,
        driver: volume.driver,
        mountpoint: volume.mountpoint,
      },
      search: volume.name,
      inUse: volume.inUse,
      removable: true,
    }));
  }
  return networks.map((network) => ({
    key: network.id,
    target: network.name,
    values: {
      name: network.name,
      driver: network.driver,
      id: network.id.slice(0, 12),
    },
    search: `${network.name} ${network.id}`,
    inUse: null,
    removable: !network.builtIn,
  }));
}

/**
 * What a prune of unused images or networks takes. Images kept for going back
 * carry a termix-rollback tag and stay.
 */
export function prunable(
  section: ResourceSection,
  { images, networks }: Resources,
): string[] {
  if (section === "networks") {
    return networks
      .filter((network) => !network.builtIn && network.inUse === false)
      .map((network) => network.name);
  }
  const kept = new Set(
    images
      .filter((image) => image.repository.includes("termix-rollback/"))
      .map((image) => image.id),
  );
  return images
    .filter((image) => !image.inUse && !kept.has(image.id))
    .map((image) =>
      image.repository === "<none>"
        ? image.id.slice(0, 12)
        : `${image.repository}:${image.tag}`,
    );
}
