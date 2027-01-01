import { capLines } from "../../../utils/cap-lines.js";
import { execCommand } from "../../../hosts/commands.js";
import { SAFE_DF } from "../../../hosts/scripts/df.js";
import { posixScript } from "../../../hosts/scripts/shell.js";
import type { Router } from "express";
import { managerHandler } from "./route-helpers.js";
import type { ManagerRoutesDeps } from "./types.js";

// Top by memory

interface MemProcessRow {
  pid: number;
  user: string;
  mem: number;
  rss: number;
  command: string;
}

// The first ps is GNU's. macOS and FreeBSD can't sort, so sort does. In sh,
// since the login shell of a BSD firewall is csh, which also wants one line.
export const TOP_MEM_CMD = `sh -c 'o=$(ps -eo pid,user:20,pmem,rss,comm --sort=-pmem --no-headers 2>/dev/null) || o=$(ps -axo pid= -o user= -o pmem= -o rss= -o comm= 2>/dev/null | sort -k3,3 -rn); printf "%s\\n" "$o" | head -n 20'`;

export function parseTopMemory(output: string): MemProcessRow[] {
  const rows: MemProcessRow[] = [];
  for (const raw of capLines(output).split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const m = line.match(/^(\d+)\s+(\S+)\s+([\d.]+)\s+(\d+)\s+(.*)$/s);
    if (!m) continue;
    rows.push({
      pid: Number(m[1]),
      user: m[2],
      mem: Number(m[3]),
      rss: Number(m[4]),
      command: m[5],
    });
  }
  return rows;
}

// Disk breakdown (per-mount)

interface MountUsage {
  filesystem: string;
  sizeKb: number;
  usedKb: number;
  availKb: number;
  usePct: number;
  mount: string;
}

const DF_SCRIPT = `${SAFE_DF}\nsdf -Pk`;

export function parseDfMounts(output: string): MountUsage[] {
  const mounts: MountUsage[] = [];
  for (const raw of capLines(output).split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const m = line.match(/^(\S+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)%\s+(.+)$/s);
    if (!m) continue;
    const fs = m[1];
    // Skip pseudo/virtual filesystems that clutter the view.
    // In a container the root itself is an overlay.
    const root = fs === "overlay" && m[6] === "/";
    if (/^(tmpfs|devtmpfs|overlay|udev|none|shm)$/.test(fs) && !root) continue;
    mounts.push({
      filesystem: fs,
      sizeKb: Number(m[2]),
      usedKb: Number(m[3]),
      availKb: Number(m[4]),
      usePct: Number(m[5]),
      mount: m[6],
    });
  }
  return mounts;
}

export function registerSimpleReadRoutes(
  app: Router,
  deps: ManagerRoutesDeps,
): void {
  const { validateHostId } = deps;
  /**
   * @openapi
   * /plugin-api/host-metrics/host-metrics/managers/top-memory/{id}:
   *   get:
   *     summary: List the processes using the most memory
   *     tags: [Host Metrics]
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema: { type: integer }
   *     responses:
   *       200: { description: The top processes by memory. }
   *       400: { description: Invalid input. }
   *       403: { description: No access to the host, or elevation denied. }
   *       500: { description: The command failed on the host. }
   */
  app.get(
    "/host-metrics/managers/top-memory/:id",
    validateHostId,
    managerHandler(deps, "connect", "top_memory", async (client) => {
      const { stdout } = await execCommand(client, TOP_MEM_CMD, 15000);
      return { processes: parseTopMemory(stdout) };
    }),
  );

  /**
   * @openapi
   * /plugin-api/host-metrics/host-metrics/managers/disk-breakdown/{id}:
   *   get:
   *     summary: List mounted filesystems and their usage
   *     tags: [Host Metrics]
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema: { type: integer }
   *     responses:
   *       200: { description: Size, used and free space per mount. }
   *       400: { description: Invalid input. }
   *       403: { description: No access to the host, or elevation denied. }
   *       500: { description: The command failed on the host. }
   */
  app.get(
    "/host-metrics/managers/disk-breakdown/:id",
    validateHostId,
    managerHandler(deps, "connect", "disk_breakdown", async (client) => {
      const { command, stdin } = posixScript(DF_SCRIPT);
      const { stdout } = await execCommand(client, command, 15000, stdin);
      return { mounts: parseDfMounts(stdout) };
    }),
  );
}
