// What Docker or Podman keeps on disk, and the prunes that free it.
import type { Request, Response, Router } from "express";
import { getErrorMessage } from "../../utils/error-message.js";
import type { FeatureLogger } from "../shared/logger.js";
import { sendFailure } from "../shared/responses.js";
import { containerCommand } from "./docker-cli.js";
import { asDockerJob } from "./jobs.js";
import { keptImageRefs, keptImageIds, isKeptRef } from "./rollback-tags.js";
import type { DockerSession, DockerSessions } from "./sessions.js";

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

/** The last line of a prune, like "Total reclaimed space: 1.2GB". */
export function reclaimed(output: string): string {
  const match = /Total reclaimed space:\s*(.+)/i.exec(output);
  return match ? match[1].trim() : "";
}

const UNNAMED_VOLUME_RE = /^[0-9a-f]{64}$/;
const UNITS: Record<string, number> = {
  b: 1,
  kb: 1e3,
  mb: 1e6,
  gb: 1e9,
  tb: 1e12,
};

/** "87.9MB" or "7.3GB (38%)" in bytes, the way Docker writes sizes. */
export function parseSize(text: string): number {
  const match = /^\s*([\d.]+)\s*([kmgt]?b)\b/i.exec(text);
  if (!match) return 0;
  return Math.round(Number(match[1]) * UNITS[match[2].toLowerCase()]);
}

/** The rows of one table of `system df -v`, split into columns. */
function section(output: string, title: string, header: string): string[][] {
  const lines = output.split(/\r?\n/);
  const from = lines.findIndex((line) => line.startsWith(title));
  if (from < 0) return [];
  const head = lines.findIndex(
    (line, index) => index > from && line.startsWith(header),
  );
  if (head < 0) return [];
  const rows: string[][] = [];
  for (const line of lines.slice(head + 1)) {
    if (!line.trim()) break;
    rows.push(line.trim().split(/\s{2,}/));
  }
  return rows;
}

export function parseDiskDetail(output: string) {
  const images = section(output, "Images space usage", "REPOSITORY")
    .filter((row) => row.length >= 8)
    .map((row) => ({
      repository: row[0],
      tag: row[1],
      id: row[2],
      size: parseSize(row[4]),
      uniqueSize: parseSize(row[6]),
      containers: Number(row[7]) || 0,
    }));
  const containers = section(output, "Containers space usage", "CONTAINER ID")
    .filter((row) => row.length >= 7)
    // The command column may be split up, so the rest is read from the end.
    .map((row) => {
      const status = row[row.length - 2];
      return {
        id: row[0],
        image: row[1],
        size: parseSize(row[row.length - 4]),
        status,
        name: row[row.length - 1],
        running: /^(up\b|running|paused|restarting)/i.test(status),
      };
    });
  const volumes = section(output, "Local Volumes space usage", "VOLUME NAME")
    .filter((row) => row.length >= 3)
    .map((row) => ({
      name: row[0],
      links: Number(row[1]) || 0,
      size: parseSize(row[2]),
      named: !UNNAMED_VOLUME_RE.test(row[0]),
    }));
  return { images, containers, volumes };
}

interface SummaryLine {
  Type?: string;
  Size?: string;
  Reclaimable?: string;
  TotalCount?: string | number;
  Total?: number;
}

/** `system df --format`: a JSON line per kind in Docker, one array in Podman. */
export function parseDiskSummary(output: string): Map<string, DiskSummary> {
  const text = output.trim();
  const lines: SummaryLine[] = [];
  try {
    if (text.startsWith("["))
      lines.push(...(JSON.parse(text) as SummaryLine[]));
    else {
      for (const line of text.split(/\r?\n/)) {
        if (line.startsWith("{")) lines.push(JSON.parse(line) as SummaryLine);
      }
    }
  } catch {
    return new Map();
  }
  return new Map(
    lines.map((line) => [
      String(line.Type),
      {
        size: parseSize(line.Size ?? ""),
        reclaimable: parseSize(line.Reclaimable ?? ""),
        count: Number(line.TotalCount ?? line.Total) || 0,
      },
    ]),
  );
}

type Run = (args: string) => Promise<string>;

export async function readDiskUsage(
  run: Run,
  podman: boolean,
): Promise<DiskUsage> {
  const [detail, totals, kept] = await Promise.all([
    run("system df -v"),
    run(`system df --format ${podman ? "json" : "'{{json .}}'"}`),
    keptImageIds(run),
  ]);
  const parsed = parseDiskDetail(detail);
  const summary = parseDiskSummary(totals);
  const none = { size: 0, reclaimable: 0, count: 0 };
  const images = parsed.images.map((image) => ({
    ...image,
    kept: isKeptRef(image.repository) || kept.has(image.id.slice(0, 12)),
  }));
  const held = images
    .filter((image) => image.kept && image.containers === 0)
    .reduce((sum, image) => sum + image.uniqueSize, 0);
  const imageTotals = summary.get("Images") ?? none;
  return {
    images,
    containers: parsed.containers,
    volumes: parsed.volumes,
    summary: {
      images: {
        ...imageTotals,
        reclaimable: Math.max(0, imageTotals.reclaimable - held),
      },
      containers: summary.get("Containers") ?? none,
      volumes: summary.get("Local Volumes") ?? none,
      buildCache: podman ? null : (summary.get("Build Cache") ?? none),
    },
  };
}

/**
 * Removes every image no container uses. `image prune -a` would also take the
 * ones kept for going back, so with any of those the rest go by name.
 */
export async function pruneUnusedImages(run: Run): Promise<string> {
  const refs = await keptImageRefs(run);
  if (refs.length === 0) return reclaimed(await run("image prune -f -a"));

  const detail = parseDiskDetail(await run("system df -v"));
  const kept = await keptImageIds(run);
  const unused = new Set(
    detail.images
      .filter((image) => image.containers === 0)
      .map((image) => image.id.slice(0, 12))
      .filter((id) => !kept.has(id)),
  );
  const listed = await run(
    'image ls --format "{{.ID}}\\t{{.Repository}}\\t{{.Tag}}"',
  );
  const targets = listed
    .split(/\r?\n/)
    .map((line) => line.trim().split("\t"))
    .filter(([id]) => id && unused.has(id.slice(0, 12)))
    .map(([id, repository, tag]) =>
      repository === "<none>" || tag === "<none>" ? id : `${repository}:${tag}`,
    )
    .filter((ref) => /^[a-zA-Z0-9][a-zA-Z0-9._\-/:@]{0,254}$/.test(ref));
  if (targets.length === 0) return "";
  // An image another one builds on is refused; the others still go.
  await run(`image rm ${targets.join(" ")}`).catch((error) => {
    if (!/image|conflict|dependent/i.test(getErrorMessage(error, ""))) {
      throw error;
    }
  });
  return "";
}

/** Removes unused volumes by name, only those that are still unused. */
export async function removeUnusedVolumes(
  run: Run,
  pick: (name: string) => boolean,
): Promise<string[]> {
  const listed = await run(
    'volume ls --filter dangling=true --format "{{.Name}}"',
  );
  const names = listed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((name) => /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,254}$/.test(name))
    .filter(pick);
  if (names.length > 0) await run(`volume rm ${names.join(" ")}`);
  return names;
}

export const PRUNE_KINDS = [
  "containers",
  "dangling-images",
  "unused-images",
  "unnamed-volumes",
  "named-volumes",
  "build-cache",
] as const;
type PruneKind = (typeof PRUNE_KINDS)[number];

async function prune(
  run: Run,
  kind: PruneKind,
  names: string[],
): Promise<{ freed: string; removed: string[] }> {
  if (kind === "containers") {
    return { freed: reclaimed(await run("container prune -f")), removed: [] };
  }
  if (kind === "dangling-images") {
    return { freed: reclaimed(await run("image prune -f")), removed: [] };
  }
  if (kind === "unused-images") {
    return { freed: await pruneUnusedImages(run), removed: [] };
  }
  if (kind === "build-cache") {
    const output = await run("builder prune -a -f");
    const total = /^Total:\s*(.+)$/m.exec(output)?.[1]?.trim();
    return { freed: reclaimed(output) || total || "", removed: [] };
  }
  const listed = new Set(names);
  const removed = await removeUnusedVolumes(run, (name) =>
    kind === "unnamed-volumes"
      ? UNNAMED_VOLUME_RE.test(name)
      : listed.has(name),
  );
  return { freed: "", removed };
}

interface Deps {
  sessions: DockerSessions;
  log: FeatureLogger;
  sessionOf: (req: Request, res: Response) => DockerSession | null;
  canChange: (session: DockerSession, res: Response) => Promise<boolean>;
}

export function registerDisk(
  router: Router,
  { sessions, log, sessionOf, canChange }: Deps,
): void {
  const runOn =
    (session: DockerSession): Run =>
    (args) =>
      sessions.exec(
        session,
        containerCommand(session.cli, args, session.isWindows),
      );

  /**
   * @openapi
   * /plugin-api/docker/disk/{sessionId}:
   *   get:
   *     summary: Disk use
   *     description: Images, containers, volumes and build cache with their sizes, what is in use and what a prune would free.
   *     tags:
   *       - Docker
   *     parameters:
   *       - in: path
   *         name: sessionId
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: Disk use.
   *       400:
   *         description: SSH session not found or not connected.
   *       422:
   *         description: The host answered with an error
   *       500:
   *         description: Failed to read disk use.
   */
  router.get("/disk/:sessionId", async (req, res) => {
    const session = sessionOf(req, res);
    if (!session) return;
    if (session.isWindows) {
      return res.status(400).json({ error: "Disk use needs Linux or macOS" });
    }
    try {
      res.json(
        await sessions.run(session, () =>
          readDiskUsage(runOn(session), session.runtime === "podman"),
        ),
      );
    } catch (error) {
      log.error("Failed to read Docker disk use", error, {
        hostId: session.hostId,
      });
      sendFailure(res, error, "Failed to read disk use");
    }
  });

  /**
   * @openapi
   * /plugin-api/docker/disk/{sessionId}/prune:
   *   post:
   *     summary: Free disk space
   *     description: Prunes one kind. Unused images kept for going back to are left. Named volumes are only removed when listed by name. Needs edit access to the host.
   *     tags:
   *       - Docker
   *     parameters:
   *       - in: path
   *         name: sessionId
   *         required: true
   *         schema:
   *           type: string
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [kind]
   *             properties:
   *               kind:
   *                 type: string
   *                 enum: [containers, dangling-images, unused-images, unnamed-volumes, named-volumes, build-cache]
   *               names:
   *                 type: array
   *                 items:
   *                   type: string
   *     responses:
   *       200:
   *         description: What was freed.
   *       400:
   *         description: Unknown kind, or SSH session not found.
   *       403:
   *         description: No edit access to this host.
   *       422:
   *         description: The runtime refused.
   */
  router.post("/disk/:sessionId/prune", async (req, res) => {
    const session = sessionOf(req, res);
    if (!session) return;
    if (!(await canChange(session, res))) return;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const kind = PRUNE_KINDS.find((value) => value === body.kind);
    if (!kind) return res.status(400).json({ error: "Unknown kind" });
    const names = Array.isArray(body.names)
      ? body.names.filter((name): name is string => typeof name === "string")
      : [];
    if (session.isWindows) {
      return res.status(400).json({ error: "Disk use needs Linux or macOS" });
    }
    try {
      const result = await sessions.run(session, () =>
        asDockerJob(
          session,
          "docker-prune",
          { key: "jobs.title.dockerPrune" },
          () => prune(runOn(session), kind, names),
        ),
      );
      log.info("Docker prune", {
        hostId: session.hostId,
        kind,
        removed: result.removed.length,
      });
      res.json({ success: true, ...result });
    } catch (error) {
      log.warn("Docker prune failed", { hostId: session.hostId, kind });
      res.status(422).json({
        success: false,
        error: getErrorMessage(error, "The prune failed"),
      });
    }
  });
}
