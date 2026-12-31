/**
 * What a file server may make Termix hold. A hostile one can answer forever,
 * so every answer that is kept in memory has a limit.
 */
export const LIMITS = {
  /** Rows in one folder. */
  entries: 100_000,
  /** Bytes read for one folder listing. */
  listingBytes: 24 * 1024 * 1024,
  /** Folders inside folders when deleting. */
  depth: 200,
} as const;

/** An error in our own words, safe to show, unlike text from a server. */
export class RemoteStopError extends Error {
  override name = "RemoteStopError";
}

/** Something with that name is there and may not be replaced. */
export class RemoteTakenError extends RemoteStopError {
  constructor() {
    super("Something with that name is already there");
  }
}

export function tooManyEntries(): RemoteStopError {
  return new RemoteStopError(
    "This folder has more in it than Termix can show, so it was not opened",
  );
}

/** Collects rows and stops at the limit. */
export function checkEntries(count: number): void {
  if (count > LIMITS.entries) throw tooManyEntries();
}
