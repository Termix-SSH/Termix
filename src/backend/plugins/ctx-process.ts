/**
 * ctx.process: programs on the Termix server, behind process:spawn.
 *
 * run starts a program without a shell and kills it on deactivate.
 * ensureBinary gives a plugin a verified executable pinned to one SHA-256:
 * a prebuilt copy (baked into the Docker image), the copy it downloaded
 * before, or a fresh download.
 */

import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import type {
  PluginBinarySpec,
  PluginProcess,
  PluginProcessHandle,
} from "@termix-ssh/plugin-sdk/backend";
import type { PluginManifest } from "@termix-ssh/plugin-sdk/manifest";
import { assertCapability } from "./permissions.js";
import { getPluginDataDir } from "./paths.js";
import type { DisposableBag } from "./disposables.js";
import { trackChildProcess } from "../utils/shutdown.js";
import { getErrorMessage } from "../utils/error-message.js";

type AuditFn = (
  action: string,
  details: string,
  outcome: { success: boolean; errorMessage?: string },
) => Promise<void>;

interface Deps {
  manifest: PluginManifest;
  bag: DisposableBag;
  audit: AuditFn;
  /** Where downloaded binaries go. Defaults to <DATA_DIR>/plugin-data/<id>/bin. */
  binDir?: () => string;
  /** Test seam for the download. */
  fetch?: typeof fetch;
}

const SHA256_PATTERN = /^[a-f0-9]{64}$/;
const SAFE_NAME = /^[A-Za-z0-9._-]+$/;

/** Larger than any CLI a plugin ships, small enough not to stall a boot. */
const MAX_PREBUILT_BYTES = 512 * 1024 * 1024;

/**
 * Only a regular file carrying the binary's own name is hashed, so a plugin
 * cannot use prebuilt to fingerprint arbitrary files on the server.
 */
async function isPrebuiltCandidate(
  candidate: string,
  name: string,
): Promise<boolean> {
  if (!path.isAbsolute(candidate) || path.basename(candidate) !== name) {
    return false;
  }
  try {
    const real = await fs.realpath(candidate);
    if (path.basename(real) !== name) return false;
    const stat = await fs.stat(real);
    return stat.isFile() && stat.size <= MAX_PREBUILT_BYTES;
  } catch {
    return false;
  }
}

async function sha256Of(file: string): Promise<string | null> {
  try {
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(file)) hash.update(chunk);
    return hash.digest("hex");
  } catch {
    return null;
  }
}

/**
 * Downloads through the SSRF guard, following https redirects by hand
 * because the guard refuses automatic ones (release assets redirect to a
 * CDN).
 */
async function guardedDownload(
  url: URL | string,
  init: RequestInit,
): Promise<Response> {
  const { safeOutboundFetch } =
    await import("../network/safe-outbound-fetch.js");
  let current = new URL(url.toString());
  for (let hop = 0; hop < 5; hop++) {
    const response = await safeOutboundFetch(current.toString(), {
      ...init,
      redirect: "manual",
    });
    const location = response.headers.get("location");
    if (response.status < 300 || response.status >= 400 || !location) {
      return response;
    }
    await response.body?.cancel().catch(() => {});
    current = new URL(location, current);
    if (current.protocol !== "https:") {
      throw new Error("Binary downloads must stay on https");
    }
  }
  throw new Error("Too many redirects");
}

/** Writes a download to a file as it comes in, and gives its SHA-256. */
async function saveAndHash(
  body: ReadableStream<Uint8Array>,
  file: string,
  name: string,
): Promise<string> {
  const hash = createHash("sha256");
  let total = 0;
  await pipeline(
    body,
    async function* (source: AsyncIterable<Uint8Array>) {
      for await (const chunk of source) {
        total += chunk.byteLength;
        if (total > MAX_PREBUILT_BYTES) {
          throw new Error(
            `Binary download for ${name} exceeds ${MAX_PREBUILT_BYTES} bytes`,
          );
        }
        hash.update(chunk);
        yield chunk;
      }
    },
    createWriteStream(file, { flags: "wx", mode: 0o755 }),
  );
  return hash.digest("hex");
}

function errorMessage(error: unknown): string {
  return getErrorMessage(error);
}

export function createPluginProcess(deps: Deps): PluginProcess {
  const pluginId = deps.manifest.id;
  const declared = deps.manifest.capabilities;
  const binDir =
    deps.binDir ?? (() => path.join(getPluginDataDir(pluginId), "bin"));
  const doFetch = deps.fetch ?? (guardedDownload as typeof fetch);

  const audited = async <T>(
    action: string,
    details: string,
    fn: () => Promise<T>,
  ): Promise<T> => {
    try {
      await assertCapability(pluginId, "process:spawn", declared);
      const result = await fn();
      await deps.audit(action, details, { success: true });
      return result;
    } catch (error) {
      await deps.audit(action, details, {
        success: false,
        errorMessage: errorMessage(error),
      });
      throw error;
    }
  };

  const run: PluginProcess["run"] = (file, args, options = {}) =>
    audited("process_run", `ran ${path.basename(String(file))}`, async () => {
      const child = spawn(file, [...args], {
        cwd: options.cwd,
        env: { ...baseEnvironment(), ...(options.env ?? {}) },
        stdio: ["ignore", "pipe", "pipe"],
        shell: false,
      });
      // Ended on shutdown even when the plugin's deactivate never finishes.
      trackChildProcess(child);

      let running = true;
      const kill = (signal: "SIGTERM" | "SIGKILL" = "SIGTERM") => {
        if (!running) return;
        try {
          child.kill(signal);
        } catch {
          // already gone
        }
      };
      const untrack = deps.bag.add(
        () => kill("SIGKILL"),
        `process ${path.basename(file)}`,
      );

      const timer =
        options.timeoutMs && options.timeoutMs > 0
          ? setTimeout(() => kill("SIGKILL"), options.timeoutMs)
          : null;
      timer?.unref();

      const exited = new Promise<{
        code: number | null;
        signal: string | null;
      }>((resolve, reject) => {
        child.once("error", (error) => {
          running = false;
          if (timer) clearTimeout(timer);
          untrack();
          reject(error);
        });
        child.once("close", (code, signal) => {
          running = false;
          if (timer) clearTimeout(timer);
          untrack();
          resolve({ code, signal });
        });
      });
      // A caller that never awaits exited must not see an unhandled rejection.
      exited.catch(() => {});

      child.stdout?.setEncoding("utf8");
      child.stderr?.setEncoding("utf8");

      const handle: PluginProcessHandle = {
        pid: child.pid,
        onStdout: (listener) => {
          child.stdout?.on("data", listener);
        },
        onStderr: (listener) => {
          child.stderr?.on("data", listener);
        },
        exited,
        kill,
      };
      return handle;
    });

  const download = async (
    spec: PluginBinarySpec,
    target: string,
  ): Promise<void> => {
    await assertCapability(pluginId, "network:outbound", declared);
    const url = new URL(spec.url);
    if (url.protocol !== "https:") {
      throw new Error("Binary downloads must use https");
    }
    const response = await doFetch(url, {
      redirect: "follow",
      headers: { "User-Agent": "Termix" },
    });
    if (!response.ok || !response.body) {
      await response.body?.cancel().catch(() => {});
      throw new Error(`Download failed with HTTP ${response.status}`);
    }
    const declaredLength = Number(response.headers.get("content-length"));
    if (
      Number.isFinite(declaredLength) &&
      declaredLength > MAX_PREBUILT_BYTES
    ) {
      await response.body.cancel().catch(() => {});
      throw new Error(
        `Binary download for ${spec.name} exceeds ${MAX_PREBUILT_BYTES} bytes`,
      );
    }
    const temp = `${target}.download-${randomUUID()}`;
    try {
      const actual = await saveAndHash(response.body, temp, spec.name);
      if (actual !== spec.sha256.toLowerCase()) {
        throw new Error(
          `Checksum mismatch for ${spec.name}: expected ${spec.sha256}, got ${actual}`,
        );
      }
      await fs.rename(temp, target);
    } catch (error) {
      await fs.rm(temp, { force: true }).catch(() => {});
      throw error;
    }
  };

  const ensureBinary: PluginProcess["ensureBinary"] = (spec) =>
    audited(
      "process_ensure_binary",
      `${spec.name} ${spec.version}`,
      async () => {
        if (
          !SAFE_NAME.test(spec.name) ||
          spec.name === "." ||
          spec.name === ".."
        ) {
          throw new Error(`Invalid binary name "${spec.name}"`);
        }
        const expected = spec.sha256.toLowerCase();
        if (!SHA256_PATTERN.test(expected)) {
          throw new Error(`Invalid SHA-256 for ${spec.name}`);
        }

        for (const candidate of spec.prebuilt ?? []) {
          if (!(await isPrebuiltCandidate(candidate, spec.name))) continue;
          if ((await sha256Of(candidate)) === expected) return candidate;
        }

        const dir = binDir();
        await fs.mkdir(dir, { recursive: true });
        const resolvedDir = path.resolve(dir);
        const target = path.resolve(resolvedDir, spec.name);
        if (path.dirname(target) !== resolvedDir) {
          throw new Error(`Invalid binary name "${spec.name}"`);
        }
        if ((await sha256Of(target)) === expected) return target;

        await download(spec, target);
        return target;
      },
    );

  return { run, ensureBinary };
}

/**
 * What a plugin's program inherits from the server: enough to find binaries,
 * a home and temp folder, the locale and the outbound proxy. Never the rest,
 * which holds the JWT secret, database keys and OIDC client secrets.
 */
const INHERITED_ENV = [
  "PATH",
  "PATHEXT",
  "HOME",
  "USERPROFILE",
  "APPDATA",
  "LOCALAPPDATA",
  "XDG_CONFIG_HOME",
  "XDG_CACHE_HOME",
  "TMP",
  "TEMP",
  "TMPDIR",
  "SystemRoot",
  "windir",
  "ComSpec",
  "LANG",
  "LC_ALL",
  "TZ",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "NO_PROXY",
  "http_proxy",
  "https_proxy",
  "no_proxy",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
];

export function baseEnvironment(
  env: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const inherited: NodeJS.ProcessEnv = {};
  for (const name of INHERITED_ENV) {
    if (env[name] !== undefined) inherited[name] = env[name];
  }
  return inherited;
}
