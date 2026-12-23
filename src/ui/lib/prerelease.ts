const PRERELEASE =
  /^v?\d+\.\d+\.\d+-[0-9a-z-]+(\.[0-9a-z-]+)*(\+[0-9a-z-]+(\.[0-9a-z-]+)*)?$/i;

/** Whether a version is a beta. No semver here, the first page loads this. */
export function isPrerelease(version: string | null | undefined): boolean {
  return PRERELEASE.test(version?.trim() ?? "");
}
