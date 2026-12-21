export interface ParsedAddress {
  ip: string;
  port?: number;
  username?: string;
}

function toPort(value: string | undefined): number | undefined {
  if (!value || !/^\d{1,5}$/.test(value)) return undefined;
  const port = Number(value);
  return port >= 1 && port <= 65535 ? port : undefined;
}

/** user@host, host:port, [v6]:port and ssh://user@host:port. */
function splitTarget(target: string): ParsedAddress | null {
  let rest = target.replace(/^ssh:\/\//i, "").replace(/\/$/, "");
  let username: string | undefined;
  const at = rest.lastIndexOf("@");
  if (at > 0) {
    username = rest.slice(0, at);
    rest = rest.slice(at + 1);
  }
  let port: number | undefined;
  const bracket = /^\[([^\]]+)\](?::(\d+))?$/.exec(rest);
  if (bracket) {
    rest = bracket[1];
    port = toPort(bracket[2]);
  } else if ((rest.match(/:/g) ?? []).length === 1) {
    const [host, maybePort] = rest.split(":");
    port = toPort(maybePort);
    if (port === undefined) return null;
    rest = host;
  }
  if (!rest || /\s/.test(rest)) return null;
  return {
    ip: rest,
    ...(port !== undefined ? { port } : {}),
    ...(username ? { username } : {}),
  };
}

/**
 * Reads what someone pasted into the address box: a plain address, or an ssh
 * command like "ssh user@host -p 2222". Null when it is just an address with
 * nothing else to fill in, so typing stays as it is.
 */
export function parsePastedAddress(text: string): ParsedAddress | null {
  const value = text.trim();
  if (!value) return null;
  const words = value.split(/\s+/);
  if (words[0] === "ssh") {
    let port: number | undefined;
    let username: string | undefined;
    let target: string | undefined;
    for (let i = 1; i < words.length; i++) {
      const word = words[i];
      if (word === "-p") port = toPort(words[++i]);
      else if (word.startsWith("-p") && word.length > 2)
        port = toPort(word.slice(2));
      else if (word === "-l") username = words[++i];
      else if (/^-[46AaCfGgKkMNnqsTtVvXxYy]+$/.test(word)) continue;
      else if (word.startsWith("-")) i++;
      else if (!target) target = word;
    }
    if (!target) return null;
    const parsed = splitTarget(target);
    if (!parsed) return null;
    return {
      ...parsed,
      ...(port !== undefined ? { port } : {}),
      ...(username && !parsed.username ? { username } : {}),
    };
  }
  if (words.length > 1) return null;
  const parsed = splitTarget(value);
  if (!parsed || (parsed.port === undefined && !parsed.username)) return null;
  return parsed;
}
