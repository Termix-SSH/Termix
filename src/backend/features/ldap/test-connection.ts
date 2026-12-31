import {
  DirectoryError,
  openDirectory,
  type Directory,
  type DirectoryStage,
} from "./connection.js";
import { anyUserFilter, DEFAULT_GROUP_FILTER, fillFilter } from "./filters.js";
import type { LdapConfig } from "./types.js";

export type TestResult =
  { ok: true } | { ok: false; stage: DirectoryStage; error: string };

/**
 * Goes through what a sign in does, up to the password: connect, TLS, the
 * service bind, then a search that must find at least one user.
 */
export async function testDirectory(config: LdapConfig): Promise<TestResult> {
  let directory: Directory | null = null;
  try {
    directory = await openDirectory(config);
    await directory.bind(config.bindDN, config.bindPassword);
    const users = await directory.search(config.userSearchBase, {
      filter: anyUserFilter(config.userSearchFilter),
      attributes: [config.usernameAttribute],
      sizeLimit: 1,
    });
    if (users.length === 0) {
      throw new DirectoryError(
        "search",
        "No users found with this search base and filter",
      );
    }
    if (config.groupSearchBase && (config.adminGroup || config.roleMap)) {
      await directory.search(config.groupSearchBase, {
        filter: fillFilter(config.groupFilter || DEFAULT_GROUP_FILTER, {
          dn: users[0].dn,
          username: "termix",
        }),
        attributes: ["cn"],
        sizeLimit: 1,
      });
    }
    return { ok: true };
  } catch (error) {
    if (!(error instanceof DirectoryError)) throw error;
    return { ok: false, stage: error.stage, error: error.message };
  } finally {
    directory?.close();
  }
}
