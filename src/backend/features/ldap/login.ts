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

/** The least time a refused sign in takes. */
export const refusal = { minMs: 500 };

/** Checks a password with a bind of its own. False when it is refused. */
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

/** The person may not sign in. The message is for the log only. */
class Refused extends Error {}

interface Credentials {
  username: string;
  password: string;
}

/** Null when one is missing: an empty password would be an anonymous bind. */
function readCredentials(body: Record<string, unknown>): Credentials | null {
  const username =
    typeof body.username === "string" ? body.username.trim() : "";
  const password = typeof body.password === "string" ? body.password : "";
  return username && password ? { username, password } : null;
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

  async function groupsOf(
    service: Directory,
    config: LdapConfig,
    user: { dn: string; username: string },
  ): Promise<LdapGroup[] | null> {
    const wanted = config.adminGroup || parseRoleMap(config.roleMap).length > 0;
    if (!config.groupSearchBase || !wanted) return null;
    try {
      return await findGroups(service, config, user);
    } catch (error) {
      // Admin and mapped roles stay as they were.
      ctx.log.warn(`LDAP group check failed: ${String(error)}`);
      return null;
    }
  }

  /** Finds the user and checks the password. Throws Refused when either fails. */
  async function signInAt(
    service: Directory,
    config: LdapConfig,
    providerId: number,
    { username, password }: Credentials,
    deadline: number,
  ) {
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
      throw new Refused("the search filter matched more than one entry");
    }
    if (!entry || !userDN) throw new Refused("user not found");
    if (!right) throw new Refused("wrong password");

    const provider = identityProvider(providerId);
    const uid = await subjectOf(entry, config, username, provider);
    const email =
      firstValue(entry, attributeName(entry, "mail") ?? "mail") ||
      firstValue(entry, attributeName(entry, "email") ?? "email");
    const groups = await groupsOf(service, config, {
      dn: userDN,
      username: uid,
    });
    const roles = resolveLdapRoles({
      groups,
      roleMap: parseRoleMap(config.roleMap),
      defaultRoles: parseRoleList(config.defaultRoles),
    });

    return {
      kind: "external" as const,
      provider,
      subject: uid,
      email: email || null,
      // Termix accounts have one name, so it is the login name.
      name: uid,
      isAdmin:
        config.adminGroup && groups
          ? inGroup(groups, config.adminGroup.trim())
          : undefined,
      ...(roles ? { roles } : {}),
      allowedUsers: config.allowedUsers ?? null,
      legacy: {
        identifier: `${provider}:${uid}`,
        providerRowId: providerId,
      },
    };
  }

  async function countTry(ip: string, key: string): Promise<void> {
    const lock = await ctx.auth.loginRateLimit.begin(ip, key);
    if (!lock.locked) return;
    const error = new LoginMethodError(
      "Too many login attempts. Please try again later.",
      429,
    );
    Object.assign(error, { remainingTime: lock.remainingTime });
    throw error;
  }

  async function readyProvider(providerId: number) {
    const provider = await store.find(providerId);
    if (!provider || !provider.enabled) {
      throw new LoginMethodError("LDAP provider not found", 404);
    }
    const { config } = provider;
    if (
      !config.host ||
      !config.bindDN ||
      !config.bindPassword ||
      !config.userSearchBase ||
      !config.userSearchFilter
    ) {
      throw new LoginMethodError("LDAP provider is misconfigured", 500);
    }
    return provider;
  }

  return async function verify(
    request: PluginLoginRequest,
    instanceId: string | null,
  ): Promise<PluginVerifiedIdentity> {
    const body = request.body ?? {};
    const providerId = Number(instanceId ?? body.providerId);
    const credentials = readCredentials(body);
    if (!Number.isInteger(providerId) || !credentials) {
      throw new LoginMethodError(
        "providerId, username, and password are required",
        400,
      );
    }
    const { username, password } = credentials;
    if (username.length > MAX_USERNAME || password.length > MAX_PASSWORD) {
      throw new LoginMethodError("Invalid username or password", 401);
    }

    // Same limits as password login: an LDAP bind is a password guess.
    const clientIp = request.ip || "unknown";
    const rateLimitKey = `${providerId}:${rateLimitName(username)}`;
    const { config, row } = await readyProvider(providerId);
    await countTry(clientIp, rateLimitKey);

    const started = Date.now();
    const deadline = started + TOTAL_TIMEOUT_MS;
    let service: Directory | null = null;
    try {
      service = await openDirectory(config, deadline);
      const identity = await signInAt(
        service,
        config,
        providerId,
        credentials,
        deadline,
      );
      await ctx.auth.loginRateLimit.forgive(clientIp, rateLimitKey);
      return { ...identity, rememberMe: !!body.rememberMe, rateLimitKey };
    } catch (error) {
      if (error instanceof Refused) {
        ctx.log.warn(
          `LDAP login refused for ${JSON.stringify(username)}: ${error.message}`,
        );
        // Some servers answer faster for a name they don't know.
        await sleep(Math.max(0, refusal.minMs - (Date.now() - started)));
        throw new LoginMethodError("Invalid username or password", 401);
      }
      // Nobody guessed wrong when the directory is the problem.
      await ctx.auth.loginRateLimit.forgive(clientIp, rateLimitKey);
      if (error instanceof DirectoryError) {
        ctx.log.warn(
          `LDAP directory "${row.name}" failed at ${error.stage}: ${error.message}`,
        );
        throw new LoginMethodError("The directory could not be reached", 503);
      }
      throw error;
    } finally {
      service?.close();
    }
  };
}
