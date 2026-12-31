import type { SFTPWrapper } from "ssh2";
import {
  getSessionSftp,
  openDedicatedSftp,
  type SSHSession,
} from "./session.js";

/** Files below this size are read over the session's shared download channel. */
const DEDICATED_CHANNEL_MIN_BYTES = 8 * 1024 * 1024;

/**
 * One long-lived SFTP channel per session for small downloads. Opening a
 * channel per file costs a round trip or more and servers cap them (~10), so
 * batch downloads of small files were bound by that. It is separate from
 * session.sftp, so a stalled download does not queue browsing behind it on
 * the channel (the SSH connection itself is still shared).
 */
const bulkChannels = new WeakMap<SSHSession, Promise<SFTPWrapper>>();

function evict(session: SSHSession, channel: Promise<SFTPWrapper>) {
  // Only the cached channel may be dropped, never a newer replacement.
  if (bulkChannels.get(session) === channel) bulkChannels.delete(session);
}

function getBulkChannel(session: SSHSession): Promise<SFTPWrapper> {
  const known = bulkChannels.get(session);
  if (known) return known;
  const opened: Promise<SFTPWrapper> = openDedicatedSftp(session).then(
    (sftp) => {
      sftp.once("close", () => evict(session, opened));
      return sftp;
    },
  );
  bulkChannels.set(session, opened);
  // A failed open must not be cached.
  opened.catch(() => evict(session, opened));
  return opened;
}

export interface DownloadChannel {
  sftp: SFTPWrapper;
  /** Call when the file is read. A shared channel stays open. */
  release: () => void;
  /** Call when the host does not answer on it any more. */
  giveUp: () => void;
}

/** The channel for small files, or the session's own when none can be opened. */
export async function sharedDownloadChannel(
  session: SSHSession,
  warn: (error: Error) => void,
): Promise<DownloadChannel> {
  const opened = getBulkChannel(session);
  try {
    const sftp = await opened;
    return {
      sftp,
      release: () => {},
      giveUp: () => {
        // Uncached right away, so the next download opens a fresh one.
        evict(session, opened);
        sftp.end();
      },
    };
  } catch (error) {
    warn(error as Error);
    const sftp = await getSessionSftp(session);
    return { sftp, release: () => {}, giveUp: () => {} };
  }
}

/**
 * Big files get a channel of their own, so a server stalling on one (e.g. on
 * the CLOSE of a cancelled file) can't hold up the small ones.
 */
export async function channelForSize(
  session: SSHSession,
  shared: DownloadChannel,
  size: number,
  warn: (error: Error) => void,
): Promise<DownloadChannel> {
  if (size < DEDICATED_CHANNEL_MIN_BYTES) return shared;
  try {
    const sftp = await openDedicatedSftp(session);
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      sftp.end();
    };
    return { sftp, release, giveUp: release };
  } catch (error) {
    warn(error as Error);
    return shared;
  }
}
