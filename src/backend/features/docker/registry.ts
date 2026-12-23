// Logging in to private registries. A password only ever travels on stdin.
import { shellQuote } from "../../hosts/scripts/index.js";
import { containerCommand, type DockerCli } from "./docker-cli.js";

export const DOCKER_HUB = "docker.io";
export const REGISTRY_RE = /^[a-zA-Z0-9][a-zA-Z0-9.-]{0,252}(:\d{1,5})?$/;

export interface RegistryLogin {
  registry: string;
  username: string;
  password: string;
}

/** The registry an image comes from, Docker Hub when the name has none. */
export function registryOf(image: string): string {
  const slash = image.indexOf("/");
  if (slash < 0) return DOCKER_HUB;
  const first = image.slice(0, slash);
  if (!/[.:]/.test(first) && first !== "localhost") return DOCKER_HUB;
  return normalizeRegistry(first) ?? DOCKER_HUB;
}

/** A registry host as typed, or null. Docker Hub's other names are one. */
export function normalizeRegistry(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const host = value
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/\/.*$/, "")
    .toLowerCase();
  if (!host) return null;
  if (/^(index\.|registry-1\.|registry\.)?docker\.(io|com)$/.test(host)) {
    return DOCKER_HUB;
  }
  return REGISTRY_RE.test(host) ? host : null;
}

export interface LoginScript {
  /** Shell lines to run first. */
  setup: string;
  /** Env the commands that use the login need, for containerCommand. */
  env: string;
  /** What `setup` reads from stdin, before anything else. */
  stdin: string;
}

const NO_LOGIN: LoginScript = { setup: "", env: "", stdin: "" };

/**
 * Logs in for the commands that follow in the same script. Without `keep` the
 * login goes into a temporary folder that is deleted when the script ends, so
 * nothing stays on the host.
 */
export function loginScript(
  cli: DockerCli,
  logins: RegistryLogin[],
  keep = false,
): LoginScript {
  if (logins.length === 0) return NO_LOGIN;
  const podman = cli.runtime === "podman";
  const lines: string[] = [];
  let env = "";
  if (!keep) {
    lines.push("umask 077", "d=$(mktemp -d) || exit 1");
    const remove =
      cli.sudo === "none"
        ? 'rm -rf "$d"'
        : 'sudo -n env rm -rf "$d" 2>/dev/null; rm -rf "$d"';
    lines.push(`trap '${remove}' EXIT`, "trap 'exit 1' HUP INT TERM");
    env = 'DOCKER_CONFIG="$d"';
    if (podman) {
      env += ' REGISTRY_AUTH_FILE="$d/config.json"';
    } else {
      // An empty config makes Docker look for a password store on the host
      // and keep the login there. One made up entry stops that.
      lines.push(
        `printf '%s' '{"auths":{"termix.invalid":{}}}' > "$d/config.json"`,
        `[ -d "$HOME/.docker/cli-plugins" ] && ln -s "$HOME/.docker/cli-plugins" "$d/cli-plugins"`,
      );
      // A new config folder forgets the chosen context, so name its daemon.
      lines.push(
        `h=$(${containerCommand(cli, "context inspect --format '{{.Endpoints.docker.Host}}'")} 2>/dev/null)`,
      );
      env += ' DOCKER_HOST="$h"';
    }
  }
  // Docker warns about the temporary file on every login, so say it only when
  // the login failed. A $( ) here would lose sudo's ticket.
  const quiet = keep
    ? "2>&1 || exit 1"
    : '>"$d/login.log" 2>&1 || { cat "$d/login.log"; exit 1; }';
  let stdin = "";
  for (const { registry, username, password } of logins) {
    if (!REGISTRY_RE.test(registry)) throw new Error("Bad registry name");
    if (!username || /[\r\n\0]/.test(username + password) || !password) {
      throw new Error("A registry login needs a username and a password");
    }
    const server = registry === DOCKER_HUB ? "" : ` ${shellQuote(registry)}`;
    const login = containerCommand(
      cli,
      `login --username ${shellQuote(username)} --password-stdin${server}`,
      false,
      env,
    );
    lines.push(
      "IFS= read -r p",
      `printf '%s' "$p" | ${login} ${quiet}`,
      "unset p",
    );
    stdin += `${password}\n`;
  }
  return { setup: `${lines.join("\n")}\n`, env, stdin };
}
