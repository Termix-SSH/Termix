interface LoginRecord {
  user: string;
  ip: string;
  time: string;
  status: "success" | "failed";
}

interface LoginStats {
  recentLogins: LoginRecord[];
  failedLogins: LoginRecord[];
  totalLogins: number;
  uniqueIPs: number;
  /** The host has no tool that lists sign ins. */
  noRecords?: boolean;
}

const DAY = /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)/;

/** A `last -F` line: user, terminal, address, then a five part date in UTC. */
function parseLogin(line: string): LoginRecord | null {
  const parts = line.trim().split(/\s+/);
  const start = parts.findIndex((part) => DAY.test(part));
  if (parts.length < 10 || start <= 0 || parts.length <= start + 4) return null;
  const [user, tty, from] = parts;
  if (user === "wtmp" || tty === "system") return null;
  const text = parts.slice(start, start + 5).join(" ");
  const date = new Date(`${text} UTC`);
  return {
    user,
    ip: from.startsWith(":") ? "local" : from,
    time: isNaN(date.getTime()) ? text : date.toISOString(),
    status: "success",
  };
}

/**
 * The time a log line starts with. Syslog leaves out the year and the zone,
 * so the host's own offset is used and a date in the future is last year's.
 */
export function logTime(line: string, zone: string, now: Date): string {
  const iso = /^\d{4}-\d\d-\d\dT\S+/.exec(line)?.[0];
  if (iso) {
    const date = new Date(iso);
    if (!isNaN(date.getTime())) return date.toISOString();
  }
  const match = /^(\w+)\s+(\d+)\s+(\d+:\d+:\d+)/.exec(line);
  if (!match) return "unknown";
  const [, month, day, time] = match;
  const at = (year: number) =>
    new Date(`${month} ${day}, ${year} ${time} ${zone}`);
  const year = now.getUTCFullYear();
  // A host ahead of UTC is already in the new year on December 31. A day of
  // room, so a host whose clock runs ahead does not log into last year.
  const date = [year + 1, year, year - 1]
    .map(at)
    .find(
      (d) => !isNaN(d.getTime()) && d.getTime() <= now.getTime() + 86_400_000,
    );
  return date?.toISOString() ?? `${month} ${day} ${time}`;
}

function parseFailedLogin(line: string, zone: string, now: Date): LoginRecord {
  return {
    user: /for (?:invalid user )?(\S+)/.exec(line)?.[1] ?? "unknown",
    ip: /from ((?=[\da-f]*:)[\da-f:.]+|[\d.]+)\s/i.exec(line)?.[1] ?? "unknown",
    time: logTime(line, zone, now),
    status: "failed",
  };
}

/** The LAST, ZONE and FAILED sections of a sample. */
export function readLogins(
  text: Record<string, string>,
  now = new Date(),
): LoginStats {
  const lines = (value = "") => value.split("\n").filter((l) => l.trim());
  const zone = /^[+-]\d{4}$/.test(text.ZONE ?? "") ? text.ZONE : "+0000";
  const recentLogins = lines(text.LAST)
    .map(parseLogin)
    .filter((login): login is LoginRecord => login !== null);
  const failedLogins = lines(text.FAILED).map((line) =>
    parseFailedLogin(line, zone, now),
  );
  const addresses = new Set(
    [...recentLogins, ...failedLogins]
      .map((login) => login.ip)
      .filter((ip) => ip !== "local" && ip !== "unknown"),
  );
  return {
    recentLogins: recentLogins.slice(0, 10),
    failedLogins: failedLogins.slice(0, 10),
    totalLogins: recentLogins.length,
    uniqueIPs: addresses.size,
    ...("NOLAST" in text && { noRecords: true }),
  };
}
