import type { Recording } from "@/types/session-recording/api";

const TYPES: Record<string, string> = {
  ssh: "SSH",
  local: "local",
  serial: "serial",
  docker: "Docker",
  telnet: "Telnet",
  rdp: "RDP",
  vnc: "VNC",
  ard: "ARD",
  rustdesk: "RustDesk",
};
/** Types whose names are words, so they are translated. */
const WORDS = new Set(["local", "serial"]);

export function typeName(protocol: string, t: (key: string) => string): string {
  if (WORDS.has(protocol)) {
    return t(`features.session-recording.type.${protocol}`);
  }
  return TYPES[protocol] ?? protocol.toUpperCase();
}

const two = (value: number) => String(value).padStart(2, "0");

/** 1:05, or 1:02:05 from an hour on. */
export function clock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total / 60) % 60;
  const seconds = two(total % 60);
  return hours > 0
    ? `${hours}:${two(minutes)}:${seconds}`
    : `${minutes}:${seconds}`;
}

/** "web-1 2026-12-22 14:05", for a file name or a job. */
export function recordingTitle(recording: Recording): string {
  const at = new Date(recording.startedAt);
  const name = recording.target ?? `#${recording.id}`;
  if (Number.isNaN(at.getTime())) return name;
  const day = [at.getFullYear(), two(at.getMonth() + 1), two(at.getDate())];
  return `${name} ${day.join("-")} ${two(at.getHours())}:${two(at.getMinutes())}`;
}

/** Seconds out of "90", "1:30", "1:02:03" or "1h2m3s". Null for anything else. */
export function readTime(text: string): number | null {
  const value = text.trim().toLowerCase();
  if (/^\d+(\.\d+)?$/.test(value)) return Number(value);
  if (/^\d+(:\d{1,2}){1,2}$/.test(value)) {
    return value.split(":").reduce((sum, part) => sum * 60 + Number(part), 0);
  }
  const parts = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(value);
  if (!parts || !value) return null;
  const [, hours = 0, minutes = 0, seconds = 0] = parts;
  return Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds);
}
