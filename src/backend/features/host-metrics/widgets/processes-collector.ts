import { execCommand } from "../../../hosts/commands.js";
import type { Client } from "ssh2";

interface ProcessRow {
  pid: string;
  user: string;
  cpu: string;
  mem: string;
  command: string;
}

interface ProcessUsage {
  total: number | null;
  running: number | null;
  top: ProcessRow[];
}

const TOP = 10;
const COMMAND_LENGTH = 50;

/** Reads `ps aux` output, busiest first where the host can sort. */
function parsePsAux(output: string): ProcessUsage {
  const rows = output
    .split("\n")
    .slice(1)
    .map((line) => line.trim().split(/\s+/))
    .filter((parts) => parts.length >= 11);
  const number = (value: string) => String(Number(value) || 0);
  return {
    total: rows.length || null,
    running: rows.length
      ? rows.filter((parts) => parts[7].startsWith("R")).length
      : null,
    top: rows.slice(0, TOP).map((parts) => ({
      pid: parts[1],
      user: parts[0],
      cpu: number(parts[2]),
      mem: number(parts[3]),
      command: parts.slice(10).join(" ").substring(0, COMMAND_LENGTH),
    })),
  };
}

export async function collectProcessesMetrics(
  client: Client,
): Promise<ProcessUsage> {
  try {
    return parsePsAux((await execCommand(client, "ps aux -r")).stdout);
  } catch {
    return { total: null, running: null, top: [] };
  }
}

/** The process sections of a sample. Hosts without /proc send `ps aux`. */
export function readProcesses(text: Record<string, string>): ProcessUsage {
  if (text.PS) return parsePsAux(text.PS);
  const [total, , running] = (text.COUNTS ?? "").split(/\s+/).map(Number);
  const commands = new Map<string, string>();
  for (const part of (text.ARGS ?? "").split(/==> (?=\/(?:proc|dev)\/)/)) {
    const match = /^\/proc\/(\d+)\/cmdline <==\n?([\s\S]*)/.exec(part);
    if (match) commands.set(match[1], match[2].replace(/\s+/g, " ").trim());
  }
  const names = new Map<string, string>();
  for (const line of (text.USERS ?? "").split("\n")) {
    const [name, , uid] = line.split(":");
    if (uid) names.set(uid, name);
  }
  return {
    total: total || null,
    running: total ? running : null,
    top: (text.TOP ?? "")
      .split("\n")
      .map((line) => line.split("\t"))
      .filter((parts) => parts.length >= 5)
      .map(([pid, cpu, mem, user, ...name]) => ({
        pid,
        user: user.startsWith("#")
          ? (names.get(user.slice(1)) ?? user.slice(1))
          : user,
        cpu: String(Number(cpu)),
        mem: String(Number(mem)),
        // Kernel threads have no command line. ps shows them in brackets.
        command: (commands.get(pid) || `[${name.join("\t")}]`).substring(
          0,
          COMMAND_LENGTH,
        ),
      })),
  };
}
