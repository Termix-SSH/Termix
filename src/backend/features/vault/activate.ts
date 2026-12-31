import { wireId } from "../../sync/account-ids.js";
import type { FeatureContext } from "../types.js";
import { createAuthSessions } from "./auth-session.js";
import { createCertStore } from "./cert-store.js";
import {
  createProfileStore,
  SYNC_ENTITY,
  type ProfileRow,
} from "./profile-store.js";
import {
  createProviders,
  STEP_CA_ALIAS,
  STEP_CA_PROFILE_KEY,
  type ProviderDeps,
} from "./provider.js";
import { PUBLIC_PATHS, registerRoutes } from "./routes.js";
import {
  isStepCaCallbackServed,
  setStepCaCompleter,
} from "./step-ca-callback.js";
import { createRuntime } from "./step-ca-runtime.js";
import { createStepCaSessions } from "./step-ca-session.js";
import { profiles as profilesTable, tokens as tokensTable } from "./tables.js";
import { createTokenStore, type TokenRow } from "./token-store.js";

export interface ActivateOptions {
  hostOwner?: ProviderDeps["hostOwner"];
}

async function coreHostOwner(
  hostId: number,
  actor: string,
): Promise<string | null> {
  const { createCurrentHostResolutionRepository } =
    await import("../../database/repositories/factory.js");
  const host = await createCurrentHostResolutionRepository().findHostById(
    hostId,
    actor,
  );
  return (host?.userId as string | undefined) ?? null;
}

/**
 * SSH certificates from Vault, OpenBao and step-ca profiles. Keeps the
 * Vault plugin's tables, sync entity, routes and host setting, and the Step
 * CA plugin's certificate table.
 */
export async function activate(
  ctx: FeatureContext,
  options: ActivateOptions = {},
): Promise<void> {
  const profilesDb = ctx.db.define<ProfileRow>(profilesTable);
  const tokensDb = ctx.db.define<TokenRow>(tokensTable);
  const profiles = createProfileStore(ctx, profilesDb, tokensDb);
  const tokens = createTokenStore(ctx, tokensDb);
  const certs = createCertStore(ctx);

  const vaultSessions = createAuthSessions(ctx, tokens);
  const runtime = createRuntime(ctx);
  const stepCaSessions = createStepCaSessions(ctx, { certs, runtime });
  const unlink = setStepCaCompleter((query) => stepCaSessions.complete(query));
  ctx.disposables.add(() => {
    unlink();
    vaultSessions.closeAll();
    stepCaSessions.closeAll();
  });

  for (const provider of createProviders({
    ctx,
    profiles,
    tokens,
    certs,
    vaultSessions,
    stepCaSessions,
    stepCaCallbackServed: isStepCaCallbackServed,
    hostOwner: options.hostOwner ?? coreHostOwner,
  })) {
    ctx.auth.registerSshAuthProvider(provider);
  }

  // Same wire name as 2.8, where core synced it. Hosts point at a profile
  // through the profileId host setting, not a column, so nothing references it.
  ctx.sync.registerEntity(
    {
      type: SYNC_ENTITY,
      table: profilesDb,
      order: 20,
    },
    { matchUnsynced: ["name", "provider", "vaultAddr"] },
  );

  // A host's profileId is a local row id; remote sync carries the profile's
  // syncId instead, which is the same on both sides.
  ctx.registry.provide("vault.hostSettingsSync", {
    exportValue: async (key: string, value: unknown) => {
      if (key !== "profileId" || typeof value !== "number") return value;
      const profile = await profiles.findById(value);
      return profile?.syncId ? wireId(profile.userId, profile.syncId) : null;
    },
    importValue: async (key: string, value: unknown, userId: string) =>
      key === "profileId" && typeof value === "string"
        ? ((await profiles.findBySyncId(userId, value))?.id ?? null)
        : value,
  });

  // A 26.12 export of a Step CA host carries no profile: it gets the one the
  // Step CA settings became.
  ctx.registry.provide(
    "vault.hostImportNormalizer",
    async (raw: Record<string, unknown>) => {
      if (raw.authType !== STEP_CA_ALIAS) return null;
      const carried = (
        raw.pluginSettings as
          Record<string, Record<string, unknown>> | undefined
      )?.vault;
      if (carried?.profileId != null) return null;
      const id = Number(await ctx.kv.get(STEP_CA_PROFILE_KEY));
      return Number.isInteger(id) && id > 0 ? { profileId: id } : null;
    },
  );

  registerRoutes(
    ctx,
    ctx.http.router({ public: PUBLIC_PATHS }),
    profiles,
    vaultSessions,
  );
}
