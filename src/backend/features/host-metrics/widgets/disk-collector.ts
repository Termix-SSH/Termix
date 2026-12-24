import {
  buildFilesystemList,
  filterExcludedFilesystems,
  mergeMonitoredFilesystems,
  parseDfLines,
  selectPrimaryFilesystem,
  withInodes,
  type DiskFilesystem,
  type MonitoredMount,
} from "../../../hosts/scripts/index.js";

export { selectPrimaryFilesystem } from "../../../hosts/scripts/index.js";

type DiskMetrics = {
  percent: number | null;
  usedHuman: string | null;
  totalHuman: string | null;
  availableHuman: string | null;
  mount: string | null;
  inodesPercent?: number | null;
  filesystems: DiskFilesystem[];
};

/** The sample for a list of filesystems, with one of them up front. */
export function headline(
  filesystems: DiskFilesystem[],
  main: DiskFilesystem | null,
): DiskMetrics {
  return {
    percent: main?.percent ?? null,
    usedHuman: main?.usedHuman ?? null,
    totalHuman: main?.totalHuman ?? null,
    availableHuman: main?.availableHuman ?? null,
    mount: main?.mount ?? null,
    ...(main?.inodesPercent !== undefined && {
      inodesPercent: main.inodesPercent,
    }),
    filesystems,
  };
}

/** The filesystem types in the `mount` output of macOS and FreeBSD. */
export function parseDarwinMountTypes(output: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const line of output.split("\n")) {
    // Device names can contain spaces (e.g. autofs's "map auto_home"), so
    // match the literal " on " / " (" separators rather than a single token.
    const match = line.match(/^.+? on (.+?) \(([^,)]+)/);
    if (match) map.set(match[1], match[2].trim());
  }
  return map;
}

/** Makes the chosen mount the primary one when the host still has it. */
export function applyDefaultMount(
  metrics: DiskMetrics,
  defaultMount?: string | null,
): DiskMetrics {
  const wanted = defaultMount?.trim();
  if (!wanted) return metrics;
  const match = metrics.filesystems.find(
    (fs) =>
      fs.mount === wanted || fs.mount.toLowerCase() === wanted.toLowerCase(),
  );
  return match ? headline(metrics.filesystems, match) : metrics;
}

/** Disk use from the DF sections: `df -TkP` and, for inodes, `df -iP`. */
export function readDisk(
  text: Record<string, string>,
  mounts: {
    excludedMounts?: string[] | null;
    monitoredMounts?: MonitoredMount[] | null;
    defaultMount?: string | null;
  },
): DiskMetrics {
  const list = (key: string) =>
    withInodes(
      buildFilesystemList(parseDfLines(text[`DF${key}`] ?? ""), null, 1024),
      text[`DFI${key}`] ?? "",
    );
  const monitored = (mounts.monitoredMounts ?? []).filter((entry) =>
    Boolean(entry.path.trim()),
  );
  const filesystems = filterExcludedFilesystems(
    mergeMonitoredFilesystems(
      list(""),
      monitored,
      monitored.map((_entry, i) => list(`:${i}`)[0] ?? null),
    ),
    mounts.excludedMounts,
  );
  return applyDefaultMount(
    headline(filesystems, selectPrimaryFilesystem(filesystems)),
    mounts.defaultMount,
  );
}
