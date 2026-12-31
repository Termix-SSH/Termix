import { canEditHost } from "@/hosts/editor/host-permissions";
import type { BulkEditChanges, BulkEditFailure } from "@/types/bulk-edit";
import type { Host } from "@/types/ui-types";

export type Toggle = "keep" | "on" | "off";

/** Every field starts as "keep as is": empty text or "keep". */
export interface BulkForm {
  credential: string;
  username: string;
  port: string;
  jump: "keep" | "none" | "via";
  hops: string[];
  theme: string;
  fontSize: string;
  keepaliveInterval: string;
  keepaliveCountMax: string;
  legacy: Toggle;
  forwarding: Toggle;
  keyboard: Toggle;
  statusCheck: Toggle;
  careful: Toggle;
  interval: "keep" | "default" | "custom";
  intervalSeconds: string;
}

export const EMPTY_BULK_FORM: BulkForm = {
  credential: "",
  username: "",
  port: "",
  jump: "keep",
  hops: [""],
  theme: "",
  fontSize: "",
  keepaliveInterval: "",
  keepaliveCountMax: "",
  legacy: "keep",
  forwarding: "keep",
  keyboard: "keep",
  statusCheck: "keep",
  careful: "keep",
  interval: "keep",
  intervalSeconds: "60",
};

export const NUMBER_RANGES = {
  port: [1, 65535],
  fontSize: [8, 72],
  keepaliveInterval: [1, 3600],
  keepaliveCountMax: [1, 100],
  intervalSeconds: [5, 86400],
} as const;

export type NumberField = keyof typeof NUMBER_RANGES;

function readNumber(
  form: BulkForm,
  field: NumberField,
  invalid: Set<NumberField>,
): number | undefined {
  const text = form[field].trim();
  if (!text) return undefined;
  const value = Number(text);
  const [min, max] = NUMBER_RANGES[field];
  if (!Number.isInteger(value) || value < min || value > max) {
    invalid.add(field);
    return undefined;
  }
  return value;
}

/** What the form would change, and the numbers that are out of range. */
export function formChanges(form: BulkForm): {
  changes: BulkEditChanges;
  invalid: Set<NumberField>;
} {
  const changes: BulkEditChanges = {};
  const invalid = new Set<NumberField>();
  if (form.credential) changes.credentialId = Number(form.credential);
  if (form.username.trim()) changes.username = form.username.trim();
  const port = readNumber(form, "port", invalid);
  if (port !== undefined) changes.port = port;
  if (form.jump === "none") changes.jumpHosts = [];
  if (form.jump === "via") {
    const hops = form.hops.filter(Boolean);
    if (hops.length > 0) {
      changes.jumpHosts = hops.map((id) => ({ hostId: Number(id) }));
    }
  }
  const keepaliveInterval = readNumber(form, "keepaliveInterval", invalid);
  if (keepaliveInterval !== undefined) {
    changes.keepaliveInterval = keepaliveInterval;
  }
  const keepaliveCountMax = readNumber(form, "keepaliveCountMax", invalid);
  if (keepaliveCountMax !== undefined) {
    changes.keepaliveCountMax = keepaliveCountMax;
  }
  const toggles = [
    ["legacy", "allowLegacyAlgorithms"],
    ["forwarding", "agentForwarding"],
    ["keyboard", "forceKeyboardInteractive"],
    ["statusCheck", "statusCheckEnabled"],
    ["careful", "careful"],
  ] as const;
  for (const [field, key] of toggles) {
    if (form[field] !== "keep") changes[key] = form[field] === "on";
  }
  if (form.interval === "default") changes.statusCheckInterval = null;
  if (form.interval === "custom") {
    const seconds = readNumber(form, "intervalSeconds", invalid);
    if (seconds !== undefined) changes.statusCheckInterval = seconds;
  }
  const terminal: Record<string, unknown> = {};
  if (form.theme) terminal.theme = form.theme;
  const fontSize = readNumber(form, "fontSize", invalid);
  if (fontSize !== undefined) terminal.fontSize = fontSize;
  if (Object.keys(terminal).length > 0) {
    changes.pluginSettings = { "ssh-terminal": terminal };
  }
  return { changes, invalid };
}

export interface Skipped {
  host: Host;
  code: BulkEditFailure;
}

/**
 * Which hosts the server would refuse, so the form says so before saving.
 * The server checks again: this is only the preview.
 */
export function splitHosts(
  hosts: Host[],
  changes: BulkEditChanges,
): { changing: Host[]; skipped: Skipped[] } {
  // Personal terminal settings are the only thing a lock leaves alone.
  const writesHost = Object.keys(changes).some(
    (key) => key !== "pluginSettings",
  );
  const signIn =
    changes.credentialId !== undefined || changes.username !== undefined;
  const changing: Host[] = [];
  const skipped: Skipped[] = [];
  for (const host of hosts) {
    let code: BulkEditFailure | null = null;
    if (writesHost && host.lock) code = "locked";
    // Access on its own, leaving the lock to the line above.
    else if (!canEditHost({ ...host, lock: undefined })) code = "denied";
    else if (changes.jumpHosts?.some((jump) => String(jump.hostId) === host.id))
      code = "self_jump";
    else if (signIn && host.isShared) code = "owner_only";
    if (code) skipped.push({ host, code });
    else changing.push(host);
  }
  return { changing, skipped };
}
