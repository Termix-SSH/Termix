import type {
  DiskImage,
  DiskUsage,
  DiskVolume,
  PruneKind,
} from "@/types/docker-disk";

type DiskFamily = "images" | "containers" | "volumes" | "buildCache";

/** One thing a prune can remove, and what it would free. */
export interface DiskRow {
  kind: PruneKind;
  family: DiskFamily;
  total: number;
  /** How many things the prune would remove. */
  unused: number;
  frees: number;
}

const sum = <T>(items: T[], size: (item: T) => number) =>
  items.reduce((total, item) => total + size(item), 0);

const unusedImages = (usage: DiskUsage): DiskImage[] =>
  usage.images.filter((image) => image.containers === 0 && !image.kept);

export const unusedVolumes = (usage: DiskUsage, named: boolean): DiskVolume[] =>
  usage.volumes.filter(
    (volume) => volume.links === 0 && volume.named === named,
  );

export function diskRows(usage: DiskUsage): DiskRow[] {
  const { summary } = usage;
  const images = unusedImages(usage);
  const dangling = images.filter((image) => image.repository === "<none>");
  const volumeRow = (kind: PruneKind, named: boolean): DiskRow => {
    const unused = unusedVolumes(usage, named);
    return {
      kind,
      family: "volumes",
      total: sum(
        usage.volumes.filter((volume) => volume.named === named),
        (volume) => volume.size,
      ),
      unused: unused.length,
      frees: sum(unused, (volume) => volume.size),
    };
  };
  const imageRow = (
    kind: PruneKind,
    list: DiskImage[],
    frees: number,
    total: number,
  ): DiskRow => ({
    kind,
    family: "images",
    total,
    unused: list.length,
    frees,
  });

  return [
    {
      kind: "containers",
      family: "containers",
      total: summary.containers.size,
      unused: usage.containers.filter((item) => !item.running).length,
      frees: summary.containers.reclaimable,
    },
    imageRow(
      "dangling-images",
      dangling,
      sum(dangling, (image) => image.uniqueSize),
      // Only the untagged ones, not every image.
      sum(
        usage.images.filter((image) => image.repository === "<none>"),
        (image) => image.uniqueSize,
      ),
    ),
    imageRow(
      "unused-images",
      images,
      summary.images.reclaimable,
      summary.images.size,
    ),
    volumeRow("unnamed-volumes", false),
    volumeRow("named-volumes", true),
    ...(summary.buildCache
      ? [
          {
            kind: "build-cache" as const,
            family: "buildCache" as const,
            total: summary.buildCache.size,
            unused: summary.buildCache.count,
            frees: summary.buildCache.reclaimable,
          },
        ]
      : []),
  ];
}

/** The names of what a prune of this kind removes. */
export function doomed(usage: DiskUsage, kind: PruneKind): string[] {
  const images = unusedImages(usage);
  const nameOf = (image: DiskImage) =>
    image.repository === "<none>"
      ? image.id
      : `${image.repository}:${image.tag}`;
  if (kind === "containers") {
    return usage.containers
      .filter((item) => !item.running)
      .map((item) => item.name);
  }
  if (kind === "dangling-images") {
    return images.filter((image) => image.repository === "<none>").map(nameOf);
  }
  if (kind === "unused-images") return images.map(nameOf);
  if (kind === "build-cache") return [];
  return unusedVolumes(usage, kind === "named-volumes").map(
    (volume) => volume.name,
  );
}
