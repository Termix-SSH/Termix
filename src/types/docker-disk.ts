// Disk use and kept old images, shared by the UI and the backend.

export interface DiskImage {
  id: string;
  repository: string;
  tag: string;
  size: number;
  uniqueSize: number;
  containers: number;
  /** Held so a container can go back to it. */
  kept: boolean;
}

export interface DiskContainer {
  id: string;
  name: string;
  image: string;
  size: number;
  status: string;
  running: boolean;
}

export interface DiskVolume {
  name: string;
  size: number;
  links: number;
  /** Has a name someone gave it, so a prune asks about it on its own. */
  named: boolean;
}

export interface DiskSummary {
  size: number;
  reclaimable: number;
  count: number;
}

export interface DiskUsage {
  images: DiskImage[];
  containers: DiskContainer[];
  volumes: DiskVolume[];
  summary: {
    images: DiskSummary;
    containers: DiskSummary;
    volumes: DiskSummary;
    /** Null where the runtime has no build cache to prune. */
    buildCache: DiskSummary | null;
  };
}

export const PRUNE_KINDS = [
  "containers",
  "dangling-images",
  "unused-images",
  "unnamed-volumes",
  "named-volumes",
  "build-cache",
] as const;
export type PruneKind = (typeof PRUNE_KINDS)[number];

/** The image a container had before its last update. */
export interface Rollback {
  name: string;
  image: string;
  oldImage: string;
  compose: boolean;
  updatedAt: number;
  expiresAt: number;
}
