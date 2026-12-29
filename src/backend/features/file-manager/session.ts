import { withTimeout } from "../../utils/with-timeout.js";
import { randomUUID } from "node:crypto";

import {
  promisifySftpClose,
  promisifySftpOpen,
  promisifySftpUnlink,
  SFTP_OPEN_CREATE,
  SFTP_OPEN_EXCLUSIVE,
} from "./sftp-promisify.js";
import type { Client as SSHClient, SFTPWrapper } from "ssh2";
import { isWindowsSftpPath } from "../shared/sftp-paths.js";
import { PATH_CHECK_PREFIX, isPathCheckMarker } from "./path-check-marker.js";
import { shellQuote } from "../../../types/shell-quote.js";
import { collectExec, type ExecResult } from "../shared/exec.js";
import {
  stripSudoPromptPrefix,
  sudoStdin,
  sudoStdinCommand,
} from "../shared/sudo.js";

const CHANNEL_OPEN_TIMEOUT_MS = 20_000;
// Slow hosts need several seconds to start SFTP.
const SESSION_PROBE_TIMEOUT_MS = 20_000;

/** ssh2 never calls back once the connection is gone without a FIN or RST. */
export class SftpTimeoutError extends Error {
  constructor(what: string) {
    super(`${what} timed out`);
    this.name = "SftpTimeoutError";
  }
}

export class SessionLostError extends Error {
  constructor() {
    super("SSH connection not established");
    this.name = "SessionLostError";
  }
}

export function sftpWithin<T>(
  work: Promise<T>,
  ms: number,
  what: string,
): Promise<T> {
  return withTimeout(work, ms, () => new SftpTimeoutError(what));
}

// Serializes SSH channel open requests so only one channel negotiation is
// in-flight at a time per session. Once the channel is established the slot
// is released immediately so the next open can proceed; the channels
// themselves remain open concurrently.
export class ChannelOpenSerializer {
  private tail: Promise<void> = Promise.resolve();

  run<T>(action: () => Promise<T>): Promise<T> {
    // A deadline here means one dead open cannot hold up the whole queue.
    const bounded = () =>
      sftpWithin(action(), CHANNEL_OPEN_TIMEOUT_MS, "Opening an SSH channel");
    const next = this.tail.then(bounded, bounded);
    this.tail = next.then(
      () => {},
      () => {},
    );
    return next;
  }
}

export interface SSHSession {
  client: SSHClient;
  isConnected: boolean;
  lastActive: number;
  timeout?: NodeJS.Timeout;
  activeOperations: number;
  sudoPassword?: string;
  sftp?: SFTPWrapper;
  usedSftp?: boolean;
  sftpPending?: Promise<import("ssh2").SFTPWrapper>;
  channelOpener: ChannelOpenSerializer;
  poolKey?: string;
  userId?: string;
  hostId?: number;
  ip?: string;
  port?: number;
  username?: string;
  transferDedicated?: boolean;
  /** Found out once, for host to host copies. */
  transferPlatform?: "windows" | "unix";
  transferId?: string;
  browseSessionId?: string;
  scpLegacy?: boolean;
}

export interface PendingTOTPSession {
  client: SSHClient;
  finish: (responses: string[]) => void;
  config: import("ssh2").ConnectConfig;
  createdAt: number;
  sessionId: string;
  hostId?: number;
  ip?: string;
  port?: number;
  username?: string;
  userId: string;
  prompts?: import("ssh2").Prompt[];
  totpPromptIndex?: number;
  resolvedPassword?: string;
  sudoPassword?: string;
  scpLegacy?: boolean;
  isBrowserSignIn?: boolean;
}

/** A session id held by someone else, live or waiting on a login step. */
export function isSessionHeldByOther(
  live: Pick<SSHSession, "userId"> | undefined,
  pending: Pick<PendingTOTPSession, "userId"> | undefined,
  userId: string,
): boolean {
  if (live?.userId && live.userId !== userId) return true;
  return !!pending?.userId && pending.userId !== userId;
}

export function execWithSudo(
  session: SSHSession,
  command: string,
  sudoPassword: string,
): Promise<{ stdout: string; stderr: string; code: number }> {
  return execWithSudoBuffer(session, command, sudoPassword).then((result) => ({
    stdout: result.stdout.toString("utf8"),
    stderr: result.stderr,
    code: result.code,
  }));
}

export async function execWithSudoBuffer(
  session: SSHSession,
  command: string,
  sudoPassword: string,
  maxStdoutBytes?: number,
): Promise<ExecResult> {
  const result = await collectExec(
    (cmd, callback) => execChannel(session, cmd, callback),
    sudoStdinCommand(command),
    { stdin: sudoStdin(sudoPassword), maxStdoutBytes },
  );
  if (result.exceededLimit) return result;
  return { ...result, stdout: stripSudoPromptPrefix(result.stdout) };
}

export function execBuffer(
  session: SSHSession,
  command: string,
  maxStdoutBytes?: number,
): Promise<ExecResult> {
  return collectExec(
    (cmd, callback) => execChannel(session, cmd, callback),
    command,
    { maxStdoutBytes },
  );
}

export function getSessionSftp(
  session: SSHSession,
): Promise<import("ssh2").SFTPWrapper> {
  if (session.sftp) {
    session.usedSftp = true;
    return Promise.resolve(session.sftp);
  }

  if (session.sftpPending) {
    return session.sftpPending;
  }

  const openOnce = (): Promise<import("ssh2").SFTPWrapper> =>
    session.channelOpener.run(
      () =>
        new Promise<import("ssh2").SFTPWrapper>((resolve, reject) => {
          session.client.sftp((err, sftp) => {
            if (err) return reject(err);
            session.sftp = sftp;
            session.usedSftp = true;
            sftp.on("error", () => {
              session.sftp = undefined;
            });
            sftp.on("close", () => {
              session.sftp = undefined;
            });
            resolve(sftp);
          });
        }),
    );

  session.sftpPending = openOnce()
    .catch((err: Error) => {
      const isChannelFailure =
        err.message.toLowerCase().includes("channel open failure") ||
        err.message.toLowerCase().includes("open failed");
      if (isChannelFailure) {
        return new Promise<import("ssh2").SFTPWrapper>((resolve, reject) =>
          setTimeout(() => openOnce().then(resolve, reject), 500),
        );
      }
      return Promise.reject(err);
    })
    .finally(() => {
      session.sftpPending = undefined;
    });

  return session.sftpPending;
}

/** Closes a session whose transport stopped answering, so the next call reconnects. */
export function markSessionLost(session: SSHSession): void {
  session.isConnected = false;
  session.sftp = undefined;
  session.sftpPending = undefined;
  try {
    session.client.destroy();
  } catch {
    // Already gone.
  }
}

/**
 * Checks the transport really answers, since isConnected only changes when a
 * close reaches ssh2. Rejects with SessionLostError when it does not. Any other
 * failure, like a host with no SFTP server, is left for the caller's own path.
 */
export async function ensureSessionAlive(
  session: SSHSession,
  timeoutMs = SESSION_PROBE_TIMEOUT_MS,
): Promise<void> {
  try {
    const sftp = await sftpWithin(
      getSessionSftp(session),
      timeoutMs,
      "Opening SFTP",
    );
    await sftpWithin(
      new Promise<void>((resolve, reject) => {
        sftp.realpath(".", (err) => (err ? reject(err) : resolve()));
      }),
      timeoutMs,
      "SFTP check",
    );
  } catch (error) {
    if (error instanceof SftpTimeoutError) {
      markSessionLost(session);
      throw new SessionLostError();
    }
  }
}

/** The session's SFTP channel, after checking the connection still answers. */
export async function getLiveSessionSftp(
  session: SSHSession,
): Promise<import("ssh2").SFTPWrapper> {
  await ensureSessionAlive(session);
  return getSessionSftp(session);
}

export const SHELL_PATH_MISMATCH =
  "The SFTP and SSH shell paths could not be matched. This operation requires matching paths.";

const shellPathChecks = new WeakMap<SFTPWrapper, Promise<boolean>>();

export function isSftpUnavailable(error: unknown): boolean {
  return (
    error instanceof Error &&
    /channel open failure|open failed|subsystem request failed|unable to start subsystem/i.test(
      error.message,
    )
  );
}

async function shellPathsMatch(session: SSHSession): Promise<boolean> {
  let sftp: SFTPWrapper;
  try {
    sftp = await sftpWithin(
      getSessionSftp(session),
      SESSION_PROBE_TIMEOUT_MS,
      "Opening SFTP",
    );
  } catch (error) {
    return !session.usedSftp && isSftpUnavailable(error);
  }

  let check = shellPathChecks.get(sftp);
  if (!check) {
    check = sftpWithin(
      checkLoginDirectories(session, sftp),
      SESSION_PROBE_TIMEOUT_MS,
      "Checking SSH paths",
    ).catch(() => false);
    shellPathChecks.set(sftp, check);
  }
  return check;
}

const STALE_MARKER_AGE_S = 600;

/** A marker stays behind when the link drops mid check; clear old ones. */
export async function removeStaleMarkers(
  sftp: SFTPWrapper,
  home: string,
  nowS = Date.now() / 1000,
): Promise<void> {
  const dir = home.replace(/\/$/, "");
  try {
    const entries = await new Promise<
      Array<{ filename: string; attrs: { mtime: number } }>
    >((resolve, reject) =>
      sftp.readdir(dir || "/", (error, list) =>
        error ? reject(error) : resolve(list),
      ),
    );
    for (const entry of entries) {
      if (!isPathCheckMarker(entry.filename)) continue;
      if (nowS - entry.attrs.mtime < STALE_MARKER_AGE_S) continue;
      await promisifySftpUnlink(sftp, `${dir}/${entry.filename}`).catch(
        () => {},
      );
    }
  } catch {
    // Best effort; a home folder we cannot list has no markers to clear.
  }
}

async function checkLoginDirectories(
  session: SSHSession,
  sftp: SFTPWrapper,
): Promise<boolean> {
  const home = await new Promise<string>((resolve, reject) => {
    sftp.realpath(".", (error, value) =>
      error ? reject(error) : resolve(value),
    );
  });
  if (!home) return false;
  const windows = isWindowsSftpPath(home);
  if (!windows && !home.startsWith("/")) return false;
  const normalizeWindows = (value: string) =>
    value.replace(/\\/g, "/").replace(/^\//, "").toLowerCase();
  const pwd = await probeShell(
    session,
    windows ? "cmd.exe /d /c cd" : "pwd -P",
  );
  if (pwd === null) return false;
  if (windows ? normalizeWindows(pwd) !== normalizeWindows(home) : pwd !== home)
    return false;

  void removeStaleMarkers(sftp, home);
  // Identical directory names alone do not prove that a virtual tree points
  // at the same directory. Check a fresh marker without touching existing files.
  const markerName = `${PATH_CHECK_PREFIX}${randomUUID()}`;
  const markerPath = `${home.replace(/\/$/, "")}/${markerName}`;
  const handle = await promisifySftpOpen(
    sftp,
    markerPath,
    SFTP_OPEN_CREATE | SFTP_OPEN_EXCLUSIVE,
    0o600,
  );
  try {
    await promisifySftpClose(sftp, handle);
    const command = windows
      ? `cmd.exe /d /c if exist ${markerName} echo matched`
      : `test -f ${shellQuote(markerPath)} && printf matched`;
    return (await probeShell(session, command)) === "matched";
  } finally {
    await promisifySftpUnlink(sftp, markerPath);
  }
}

function probeShell(
  session: SSHSession,
  command: string,
): Promise<string | null> {
  return new Promise((resolve) => {
    openExecChannel(session, command, (error, stream) => {
      if (error) return resolve(null);
      let output = "";
      const timer = setTimeout(() => {
        resolve(null);
        stream.close();
      }, SESSION_PROBE_TIMEOUT_MS);
      stream.stderr.resume();
      stream.on("data", (chunk: Buffer) => {
        output += chunk.toString();
        if (output.length > 4096) {
          clearTimeout(timer);
          resolve(null);
          stream.close();
        }
      });
      stream.on("error", () => {
        clearTimeout(timer);
        resolve(null);
      });
      stream.on("close", (code: number | null) => {
        clearTimeout(timer);
        resolve(code === 0 ? output.replace(/[\r\n]+$/, "") : null);
      });
    });
  });
}

/**
 * Where the shell has a folder SFTP shows. Synology's SFTP leaves the volume
 * out of the path and puts the login's home at /home.
 */
export async function shellFolder(
  session: SSHSession,
  path: string,
  volumes = "/volume*",
): Promise<string> {
  if (!path.startsWith("/") || isWindowsSftpPath(path)) return path;
  if (await shellPathsMatch(session)) return path;
  const script = `for d in ${volumes}"$1"; do [ -d "$d" ] && printf %s "$d" && exit; done; case "$1/" in /home/*) d="$HOME\${1#/home}"; [ -d "$d" ] && printf %s "$d" && exit;; esac; printf %s "$1"`;
  const found = await probeShell(
    session,
    `sh -c ${shellQuote(script)} sh ${shellQuote(path)}`,
  );
  return found?.startsWith("/") ? found : path;
}

export function execChannel(
  session: SSHSession,
  command: string,
  callback: Parameters<typeof openExecChannel>[2],
): void {
  // The login-directory probe has no file operand and must work without SFTP.
  if (command === "pwd -P") return openExecChannel(session, command, callback);
  void shellPathsMatch(session).then((matches) => {
    if (matches) openExecChannel(session, command, callback);
    else callback(new Error(SHELL_PATH_MISMATCH), undefined as never);
  });
}

function openExecChannel(
  session: SSHSession,
  command: string,
  callback: (
    err: Error | undefined,
    stream: import("ssh2").ClientChannel,
  ) => void,
): void {
  session.channelOpener
    .run(
      () =>
        new Promise<import("ssh2").ClientChannel>((resolve, reject) => {
          session.client.exec(command, (err, stream) => {
            if (err) return reject(err);
            resolve(stream);
          });
        }),
    )
    .then(
      (stream) => callback(undefined, stream),
      (err: Error) => callback(err, undefined as never),
    );
}

/**
 * Opens an SFTP channel owned by the caller, separate from `session.sftp`.
 * The caller must `end()` it.
 */
export function openDedicatedSftp(
  session: SSHSession,
): Promise<import("ssh2").SFTPWrapper> {
  return session.channelOpener.run(
    () =>
      new Promise<import("ssh2").SFTPWrapper>((resolve, reject) => {
        session.client.sftp((err, sftp) => {
          if (err) return reject(err);
          // Failures reach the pending requests' callbacks; an unhandled
          // "error" event would take the whole backend down instead.
          sftp.on("error", () => {});
          resolve(sftp);
        });
      }),
  );
}
