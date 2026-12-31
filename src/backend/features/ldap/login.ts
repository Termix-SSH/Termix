/**
 * LDAP sign-in as a form login method: a service bind to find the user, a
 * bind as the user to check the password, then an optional group lookup.
 * Core finds or provisions the user and issues the session.
 */

import { setTimeout as sleep } from "node:timers/promises";
import {
  LoginMethodError,
  type PluginLoginRequest,
  type PluginVerifiedIdentity,
} from "../../plugins/sdk/backend.js";
import type { FeatureContext } from "../types.js";
import {
  attributeName,
  DirectoryError,
  firstValue,
  openDirectory,
  TOTAL_TIMEOUT_MS,
  type Directory,
} from "./connection.js";
import { DEFAULT_GROUP_FILTER, fillFilter, rateLimitName } from "./filters.js";
import type { ProviderStore } from "./providers.js";
import {
  inGroup,
  parseRoleList,
  parseRoleMap,
  resolveLdapRoles,
  type LdapGroup,
} from "./roles.js";
import type { LdapConfig } from "./types.js";

export const METHOD_ID = "ldap";

const MAX_USERNAME = 256;
const MAX_PASSWORD = 1024;

/**
 * Result codes that mean this user may not sign in: constraint violation,
 * no such object, invalid DN, wrong kind of login, wrong password, no access
 * and unwilling. Every other code is a directory problem.
 */
const REFUSED_CODES = new Set([19, 32, 34, 48, 49, 50, 53]);

/** The provider id identities from this directory are stored under. */
export function identityProvider(providerId: number): string {
  return `ldap:${providerId}`;
}

/** Whether an account already signs in as this name in this directory. */
async function isLinked(provider: string, subject: string): Promise<boolean> {
  const { createCurrentUserAuthRepository } =
    await import("../../database/repositories/factory.js");
  return !!(await createCurrentUserAuthRepository().findIdentity(
    provider,
    subject,
  ));
}

/** Checks a password with a bind of its own. False when it is refused. */
/** The least time a refused sign in takes. */
export const refusal = { minMs: 500 };

async function passwordIsRight(
  config: LdapConfig,
  dn: string,
  password: string,
  deadline: number,
): Promise<boolean> {
  const directory = await openDirectory(config, deadline);
  try {
    await directory.bind(dn, password);
    return true;
  } catch (error) {
    if (
      error instanceof DirectoryError &&
      error.code !== null &&
      REFUSED_CODES.has(error.code)
    ) {
      return false;
    }
    throw error;
  } finally {
    directory.close();
  }
}

async function findGroups(
  directory: Directory,
  config: LdapConfig,
  values: { dn: string; username: string },
): Promise<LdapGroup[]> {
  const entries = await directory.search(config.groupSearchBase!, {
    filter: fillFilter(config.groupFilter || DEFAULT_GROUP_FILTER, values),
    attributes: ["cn"],
  });
  return entries.map((entry) => ({
    cn: firstValue(entry, attributeName(entry, "cn") ?? "cn"),
    dn: entry.dn,
  }));
}

export function createLdapLogin(ctx: FeatureContext, store: ProviderStore) {
  /**
   * The name an account is linked under. 26.12 read the username attribute by
   * its exact name and used the typed name when the server spelled it
   * differently, so accounts linked that way keep that name.
   */
  async function subjectOf(
    entry: Parameters<typeof firstValue>[0],
    config: LdapConfig,
    username: string,
    provider: string,
  ): Promise<string> {
    const wanted = config.usernameAttribute || "uid";
    const exact = firstValue(entry, wanted);
    if (exact) return exact;
    const name = attributeName(entry, wanted);
    if (!name) {
      ctx.log.warn(
        `LDAP user has no ${wanted} attribute, using the typed name instead`,
      );
      return username;
    }
    if (await isLinked(provider, username)) return username;
    return firstValue(entry, name);
  }

  return async function verify(
    request: PluginLoginRequest,
    instanceId: string | null,
  ): Promise<PluginVerifiedIdentity> {
    const body = request.body ?? {};
    const providerId = Number(instanceId ?? body.providerId);
    const username =
      typeof body.username === "string" ? body.username.trim() : "";
    const password = typeof body.password === "string" ? body.password : "";

    // An empty password would be an anonymous bind, which servers accept.
    if (!Number.isInteger(providerId) || !username || !password) {
      throw new LoginMethodError(
        "providerId, username, and password are required",
        400,
      );
    }
    if (username.length > MAX_USERNAME || password.length > MAX_PASSWORD) {
      throw new LoginMethodError("Invalid username or password", 401);
    }

    // Same limits as password login: an LDAP bind is a password guess.
    const clientIp = request.ip || "unknown";
    const rateLimitKey = `${providerId}:${rateLimitName(username)}`;
    const lock = await ctx.auth.loginRateLimit.isLocked(clientIp, rateLimitKey);
    if (lock.locked) {
      const error = new LoginMethodError(
        "Too many login attempts. Please try again later.",
        429,
      );
      Object.assign(error, { remainingTime: lock.remainingTime });
      throw error;
    }

    const provider = await store.find(providerId);
    if (!provider || !provider.enabled) {
      throw new LoginMethodError("LDAP provider not found", 404);
    }
    const config = provider.config;
    if (
      !config.host ||
      !config.bindDN ||
      !config.bindPassword ||
      !config.userSearchBase ||
      !config.userSearchFilter
    ) {
      throw new LoginMethodError("LDAP provider is misconfigured", 500);
    }

    const started = Date.now();
    const refuse = async (reason: string) => {
      await ctx.auth.loginRateLimit.recordFailure(clientIp, rateLimitKey);
      ctx.log.warn(
        `LDAP login refused for ${JSON.stringify(username)}: ${reason}`,
      );
      // Some servers answer faster for a name they don't know.
      await sleep(Math.max(0, refusal.minMs - (Date.now() - started)));
      return new LoginMethodError("Invalid username or password", 401);
    };

    const deadline = Date.now() + TOTAL_TIMEOUT_MS;
    const providerKey = identityProvider(providerId);
    let service: Directory | null = null;
    try {
      service = await openDirectory(config, deadline);
      await service.bind(config.bindDN, config.bindPassword);

      const usernameAttribute = config.usernameAttribute || "uid";
      const entries = await service.search(config.userSearchBase, {
        filter: fillFilter(config.userSearchFilter, { username }),
        attributes: [usernameAttribute, "mail", "email"],
        sizeLimit: 2,
      });
      // Taking the first of several matches could sign in the wrong person.
      const entry = entries.length === 1 ? entries[0] : null;
      const userDN = entry?.dn ?? "";

      // An unknown user costs a bind too, so both take as long to refuse.
      const right = await passwordIsRight(
        config,
        userDN || `cn=nobody,${config.userSearchBase}`,
        password,
        deadline,
      );
      if (entries.length > 1) {
        throw await refuse("the search filter matched more than one entry");
      }
      if (!entry || !userDN) throw await refuse("user not found");
      if (!right) throw await refuse("wrong password");

      const uid = await subjectOf(entry, config, username, providerKey);
      const email =
        firstValue(entry, attributeName(entry, "mail") ?? "mail") ||
        firstValue(entry, attributeName(entry, "email") ?? "email");

      const roleMap = parseRoleMap(config.roleMap);
      let groups: LdapGroup[] | null = null;
      if (config.groupSearchBase && (config.adminGroup || roleMap.length > 0)) {
        try {
          groups = await findGroups(service, config, {
            dn: userDN,
            username: uid,
          });
        } catch (error) {
          // Admin and mapped roles stay as they were.
          ctx.log.warn(`LDAP group check failed: ${String(error)}`);
        }
      }

      const isAdmin =
        config.adminGroup && groups
          ? inGroup(groups, config.adminGroup.trim())
          : undefined;
      const roles = resolveLdapRoles({
        groups,
        roleMap,
        defaultRoles: parseRoleList(config.defaultRoles),
      });

      return {
        kind: "external",
        provider: providerKey,
        subject: uid,
        email: email || null,
        // Termix accounts have one name, so it is the login name.
        name: uid,
        isAdmin,
        ...(roles ? { roles } : {}),
        allowedUsers: config.allowedUsers ?? null,
        legacy: {
          identifier: `${providerKey}:${uid}`,
          providerRowId: providerId,
        },
        rememberMe: !!body.rememberMe,
        rateLimitKey,
      };
    } catch (error) {
      if (error instanceof DirectoryError) {
        ctx.log.warn(
          `LDAP directory "${provider.row.name}" failed at ${error.stage}: ${error.message}`,
        );
        throw new LoginMethodError("The directory could not be reached", 503);
      }
      throw error;
    } finally {
      service?.close();
    }
  };
}
