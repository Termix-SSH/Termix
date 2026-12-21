import type { PluginContext } from "../../plugins/sdk/backend.js";
import type {
  SecretSourceRecord,
  SecretSourceRepository,
} from "./repository.js";
import type { TokenStore } from "./token-store.js";
import { parseAllowlist } from "./egress.js";
import {
  PROVIDERS,
  kindsForScheme,
  providerForKind,
  type ProviderSource,
  type SecretProvider,
} from "./providers/index.js";
import { RETIRED_SCHEMES, retiredMessage } from "./providers/retired.js";
import { UNLOCK_TAB, type VaultSessions } from "./bitwarden/vault-sessions.js";

const SOURCE_HINT = /[?&]source=([A-Za-z0-9_-]{1,64})$/;

/** Takes a trailing "?source=<id>", which names one of several sources. */
export function splitSourceHint(raw: string): {
  reference: string;
  sourceId: string | null;
} {
  const reference = raw.trim();
  const match = SOURCE_HINT.exec(reference);
  return match
    ? { reference: reference.slice(0, match.index), sourceId: match[1] }
    : { reference, sourceId: null };
}

export function withSourceHint(reference: string, sourceId: string): string {
  return `${reference}${reference.includes("?") ? "&" : "?"}source=${sourceId}`;
}

/** The sources of these kinds the user can use, their own first. */
export async function usableSources(
  repository: SecretSourceRepository,
  userId: string,
  kinds: string[],
): Promise<SecretSourceRecord[]> {
  const sources = (await repository.listVisibleToUser(userId)).filter(
    (source) => kinds.includes(source.kind),
  );
  return [
    ...sources.filter((source) => source.userId === userId),
    ...sources.filter((source) => source.userId !== userId),
  ];
}

/** The source a reference names if the user can use it, else their first. */
export async function pickSecretSource(
  repository: SecretSourceRepository,
  userId: string,
  kinds: string[],
  sourceId: string | null = null,
): Promise<SecretSourceRecord | null> {
  const sources = await usableSources(repository, userId, kinds);
  return sources.find((source) => source.id === sourceId) ?? sources[0] ?? null;
}

export interface SourceDeps {
  ctx: PluginContext;
  tokenStore: TokenStore;
  sessions: VaultSessions;
}

/**
 * What a provider needs to reach a source for a user: the owner's stored
 * credential, the private hosts an admin allowed, and for per-user kinds
 * that user's own unlocked vault.
 */
export async function providerSourceFor(
  deps: SourceDeps,
  source: SecretSourceRecord,
  userId: string,
): Promise<ProviderSource> {
  const credential =
    (await deps.tokenStore.getForOwner(source.id, source.userId)) ?? "";
  const target = {
    baseUrl: source.baseUrl,
    credential,
    allowedPrivateHosts: parseAllowlist(
      await deps.ctx.settings.get<string>("privateEndpoints"),
    ),
  };
  const provider = providerForKind(source.kind);
  if (!provider?.perUser) return target;
  return {
    ...target,
    vault: () =>
      deps.sessions.open(
        { id: source.id, baseUrl: source.baseUrl, credential },
        userId,
        target,
      ),
  };
}

function registerResolver(
  deps: SourceDeps,
  repository: SecretSourceRepository,
  scheme: string,
  parse: SecretProvider["parseReference"],
): void {
  const kinds = kindsForScheme(scheme);
  deps.ctx.credentials.registerSecretResolver(
    scheme,
    async (userId, raw) => {
      const { reference, sourceId } = splitSourceHint(raw);
      const ref = parse(reference);
      if (!ref) throw new Error(`Invalid secret reference: ${reference}`);

      const source = await pickSecretSource(
        repository,
        userId,
        kinds,
        sourceId,
      );
      const provider = source ? providerForKind(source.kind) : undefined;
      if (!source || !provider) {
        throw new Error(
          `This host uses a ${scheme}:// secret reference but no secret source is configured for it`,
        );
      }

      const target = await providerSourceFor(deps, source, userId);
      if (!target.credential && provider.needsCredential) {
        throw new Error(
          "No token is stored for this secret source. Its owner needs to save the token again",
        );
      }
      return provider.resolve(deps.ctx.fetch, target, ref);
    },
    kinds.some((kind) => providerForKind(kind)?.perUser)
      ? { unlockTab: UNLOCK_TAB }
      : undefined,
  );
}

/** One resolver per scheme: op://, infisical://, bws://, vault://, bw:// and so on. */
export function registerSecretResolvers(
  deps: SourceDeps,
  repository: SecretSourceRepository,
): void {
  const seen = new Set<string>();
  for (const provider of PROVIDERS) {
    if (seen.has(provider.scheme)) continue;
    seen.add(provider.scheme);
    // Kinds sharing a scheme share its reference syntax.
    registerResolver(
      deps,
      repository,
      provider.scheme,
      provider.parseReference,
    );
  }
  for (const scheme of RETIRED_SCHEMES) {
    deps.ctx.credentials.registerSecretResolver(scheme, async () => {
      throw new Error(retiredMessage(scheme)!);
    });
  }
}
