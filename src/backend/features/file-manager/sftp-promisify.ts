type SFTPWrapper = import("ssh2").SFTPWrapper;

export const SFTP_OPEN_READ = 0x00000001;
export const SFTP_OPEN_CREATE = 0x00000002 | 0x00000008;
export const SFTP_OPEN_EXCLUSIVE = 0x00000020;
export const SFTP_OPEN_WRITE = SFTP_OPEN_CREATE | 0x00000010;
export const SFTP_OPEN_WRITE_RESUME = 0x00000001 | 0x00000002 | 0x00000008;

/** Turns one ssh2 callback call into a promise. */
export function call<T = void>(
  run: (done: (err?: Error | null, value?: T) => void) => void,
): Promise<T> {
  return new Promise((resolve, reject) => {
    run((err, value) => (err ? reject(err) : resolve(value as T)));
  });
}

type Stats = import("ssh2").Stats;

export const promisifySftpStat = (sftp: SFTPWrapper, path: string) =>
  call<Stats>((done) => sftp.stat(path, done));

/** Looks at a link itself. */
export const promisifySftpLstat = (sftp: SFTPWrapper, path: string) =>
  call<Stats>((done) => sftp.lstat(path, done));

export const promisifySftpFstat = (sftp: SFTPWrapper, handle: Buffer) =>
  call<Stats>((done) => sftp.fstat(handle, done));

export const promisifySftpRename = (
  sftp: SFTPWrapper,
  source: string,
  destination: string,
) => call((done) => sftp.rename(source, destination, done));

export const promisifySftpUnlink = (sftp: SFTPWrapper, path: string) =>
  call((done) => sftp.unlink(path, done));

export const promisifySftpRmdir = (sftp: SFTPWrapper, path: string) =>
  call((done) => sftp.rmdir(path, done));

/** A folder that is already there counts as made. */
export const promisifySftpMkdir = (
  sftp: SFTPWrapper,
  path: string,
  mode: number,
) =>
  call((done) =>
    sftp.mkdir(path, { mode }, (err) =>
      done((err as NodeJS.ErrnoException)?.code === "EEXIST" ? null : err),
    ),
  );

export const promisifySftpChmod = (
  sftp: SFTPWrapper,
  path: string,
  mode: number,
) => call((done) => sftp.chmod(path, mode, done));

export const promisifySftpReaddir = (sftp: SFTPWrapper, path: string) =>
  call<Array<{ filename: string; attrs: Stats }>>((done) =>
    sftp.readdir(path, done),
  );

export const promisifySftpOpen = (
  sftp: SFTPWrapper,
  path: string,
  flags: number,
  mode: number,
) => call<Buffer>((done) => sftp.open(path, flags, mode, done));

export const promisifySftpClose = (sftp: SFTPWrapper, handle: Buffer) =>
  call((done) => sftp.close(handle, done));
