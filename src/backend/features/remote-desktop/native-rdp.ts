// Desktop app only (Windows mstsc). It starts without a file whenever its
// command line has what the host needs: Windows warns about an unknown
// publisher for every unsigned .rdp file.
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { AUDIO_MODES, readSound } from "../../../types/rdp-sound.js";
import { asPort } from "../../utils/values.js";
import { getErrorMessage } from "../../utils/error-message.js";

interface NativeRdpOptions {
  host?: unknown;
  port?: unknown;
  username?: unknown;
  domain?: unknown;
  /** The host's own RDP settings, by the names they are saved under. */
  settings?: Record<string, unknown>;
}

function singleLine(value: unknown, maxLength = 255): string {
  return String(value ?? "")
    .replace(/[\r\n\0]/g, "")
    .trim()
    .slice(0, maxLength);
}

function side(value: unknown): number | undefined {
  const pixels = Number(value);
  return Number.isInteger(pixels) && pixels >= 200 && pixels <= 8192
    ? pixels
    : undefined;
}

export function validateNativeRdpOptions(options: NativeRdpOptions) {
  const host = singleLine(options?.host);
  const port = Number(options?.port ?? 3389);
  if (!host || host.length > 253 || /[\\/]/.test(host)) {
    throw new Error("Invalid RDP host");
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("Invalid RDP port");
  }
  const settings = options.settings ?? {};
  const width = side(settings.width);
  const height = side(settings.height);
  return {
    host,
    port,
    username: singleLine(options?.username),
    domain: singleLine(options?.domain),
    console: String(settings.console) === "true",
    ...(width && height ? { width, height } : {}),
    audioMode: AUDIO_MODES.indexOf(readSound(settings) ?? "here"),
    microphone: String(settings.microphone) === "true",
    gateway: singleLine(settings["gateway-hostname"]),
    gatewayPort: asPort(settings["gateway-port"]) ?? 443,
    remoteApp: singleLine(settings["remote-app"]),
    remoteAppArgs: singleLine(settings["remote-app-args"], 1024),
    initialProgram: singleLine(settings["initial-program"], 1024),
    initialDir: singleLine(settings["client-dir"]),
    loadBalanceInfo: singleLine(settings["load-balance-info"], 1024),
  };
}

type RdpTarget = ReturnType<typeof validateNativeRdpOptions>;

/** mstsc has no command line option for any of these. */
function needsFile(target: RdpTarget): boolean {
  return !!(
    target.gateway ||
    target.remoteApp ||
    target.initialProgram ||
    target.loadBalanceInfo
  );
}

function qualifiedUser({ username, domain }: RdpTarget): string {
  return username && domain ? `${domain}\\${username}` : username;
}

/** A prompt-for-credentials file. No password is ever written. */
export function buildRdpFile(options: NativeRdpOptions): string {
  const target = validateNativeRdpOptions(options);
  const bracket = (host: string) => (host.includes(":") ? `[${host}]` : host);
  const user = qualifiedUser(target);
  return [
    `full address:s:${bracket(target.host)}:${target.port}`,
    "prompt for credentials:i:1",
    `administrative session:i:${target.console ? 1 : 0}`,
    `audiomode:i:${target.audioMode}`,
    `audiocapturemode:i:${target.microphone ? 1 : 0}`,
    ...(user ? [`username:s:${user}`] : []),
    ...(target.width
      ? [
          "screen mode id:i:1",
          `desktopwidth:i:${target.width}`,
          `desktopheight:i:${target.height}`,
        ]
      : []),
    ...(target.gateway
      ? [
          `gatewayhostname:s:${bracket(target.gateway)}:${target.gatewayPort}`,
          "gatewayprofileusagemethod:i:1",
          "gatewayusagemethod:i:1",
          "gatewaycredentialssource:i:4",
        ]
      : []),
    ...(target.remoteApp
      ? [
          "remoteapplicationmode:i:1",
          `remoteapplicationprogram:s:${target.remoteApp}`,
          `remoteapplicationname:s:${target.remoteApp.replace(/^\|\|/, "")}`,
          `remoteapplicationcmdline:s:${target.remoteAppArgs}`,
        ]
      : []),
    ...(target.initialProgram
      ? [
          `alternate shell:s:${target.initialProgram}`,
          `shell working directory:s:${target.initialDir}`,
        ]
      : []),
    ...(target.loadBalanceInfo
      ? [`loadbalanceinfo:s:${target.loadBalanceInfo}`]
      : []),
    "",
  ].join("\r\n");
}

interface NativeRdpLauncher {
  /** The feature's own data folder (ctx.files.dataDir()). */
  dataDir: () => Promise<string>;
  /** Opens a local file with its default app (ctx.desktop.local.fs.open). */
  open: (filePath: string) => Promise<void>;
  /** Has the desktop app start mstsc for an address. */
  start: (target: {
    host: string;
    port: number;
    console: boolean;
    width?: number;
    height?: number;
  }) => Promise<{ success: boolean; error?: string }>;
}

export interface NativeRdpResult {
  success: boolean;
  error?: string;
  /** Who to sign in as, when mstsc could not be told. */
  signInAs?: string;
  /** It went through a file, so Windows shows its warning. */
  file?: boolean;
}

/** Opens Windows Remote Desktop (mstsc) on this computer. Windows only. */
export async function launchNativeRdp(
  options: NativeRdpOptions,
  launcher: NativeRdpLauncher,
  platform: NodeJS.Platform = process.platform,
): Promise<NativeRdpResult> {
  if (platform !== "win32") {
    return {
      success: false,
      error: "Windows Remote Desktop is only available on Windows",
    };
  }

  const target = validateNativeRdpOptions(options);
  if (!needsFile(target)) {
    const { host, port, width, height } = target;
    const started = await launcher.start({
      host,
      port,
      console: target.console,
      ...(width ? { width, height } : {}),
    });
    const signInAs = qualifiedUser(target);
    return started.success && signInAs ? { ...started, signInAs } : started;
  }

  const dir = path.join(await launcher.dataDir(), "native-rdp", randomUUID());
  await fs.promises.mkdir(dir, { recursive: true });
  const rdpPath = path.join(dir, "connection.rdp");
  await fs.promises.writeFile(rdpPath, buildRdpFile(options), {
    encoding: "utf8",
    mode: 0o600,
  });
  const cleanup = () =>
    fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});

  try {
    await launcher.open(rdpPath);
  } catch (error) {
    void cleanup();
    return {
      success: false,
      error: getErrorMessage(error),
    };
  }
  // mstsc reads the file once it starts.
  setTimeout(cleanup, 30_000).unref();
  return { success: true, file: true };
}
