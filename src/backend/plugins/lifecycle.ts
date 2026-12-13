/**
 * Old official plugins since Termix 27.1.0. Core has some of them built in,
 * the rest are no longer maintained but stay installable, and a community
 * developer can take one over with a hand off the official key signed.
 *
 * Servers read the index on Registry main, which only gets the status
 * fields once this release ships. So nothing here needs them: built in ids
 * come from core's own list, retired looks from what they contribute, and
 * an official entry with no status counts as no longer maintained.
 */

import crypto from "node:crypto";
import { isBuiltInFeatureId } from "../features/list.js";
import type {
  AdoptionClaim,
  RegistryPlugin,
  RegistryTier,
} from "./registry-index.js";
import { canonicalJson } from "./trust-chain.js";
import { verifyChainSignature, type TrustOptions } from "./trust.js";

export const ADOPTION_TYPE = "termix-adoption";
/** The only registry a hand off may point at. */
export const ADOPTION_REGISTRY = "community";

/** Looks the shell replaced: they are refused at load, so never offered. */
const RETIRED_KINDS = new Set(["layouts", "themes"]);

/** Not offered at all: built into core now, or a retired look. */
export function isRetiredEntry(
  plugin: Pick<RegistryPlugin, "id" | "contributes" | "status">,
  tier: RegistryTier,
): boolean {
  if (isBuiltInFeatureId(plugin.id)) return true;
  if (plugin.contributes.some((kind) => RETIRED_KINDS.has(kind))) return true;
  return tier === "official" && plugin.status === "built-in";
}

/**
 * Whether someone still looks after a listed plugin. Every official one is
 * frozen unless its entry says otherwise.
 */
export function isMaintained(
  plugin: Pick<RegistryPlugin, "status">,
  tier: RegistryTier,
): boolean {
  if (tier !== "official") return true;
  return (
    plugin.status !== undefined &&
    plugin.status !== "unmaintained" &&
    plugin.status !== "built-in"
  );
}

/** The bytes the official online key signs for a hand off. */
export function adoptionClaimBytes(
  id: string,
  claim: Pick<AdoptionClaim, "registry" | "repo" | "developer">,
): Buffer {
  return Buffer.from(
    canonicalJson({
      type: ADOPTION_TYPE,
      id,
      registry: claim.registry,
      repo: claim.repo,
      developer: claim.developer,
    }),
  );
}

/**
 * The hand off on an official entry, only when a current official key
 * signed exactly this claim, it points at the community registry, and the
 * entry is not maintained any more.
 */
export function verifiedAdoption(
  plugin: Pick<RegistryPlugin, "id" | "adoptedBy" | "status">,
  options: TrustOptions = { mode: "download" },
): AdoptionClaim | null {
  const claim = plugin.adoptedBy;
  if (!claim || claim.registry !== ADOPTION_REGISTRY) return null;
  if (isMaintained(plugin, "official")) return null;
  const bytes = adoptionClaimBytes(plugin.id, claim);
  const sha256 = crypto.createHash("sha256").update(bytes).digest("hex");
  const signed = claim.signatures.some(
    (envelope) =>
      verifyChainSignature(bytes, sha256, envelope, "official", options).ok,
  );
  return signed ? claim : null;
}

/**
 * Whether a registry may offer an id the official index lists: only the
 * one a signed hand off names, and only from the repo it names.
 */
export function adoptedInto(
  official: RegistryPlugin | undefined,
  sourceId: string,
  offered: Pick<RegistryPlugin, "repository"> | undefined,
): boolean {
  if (!official || !offered) return false;
  const claim = verifiedAdoption(official);
  return Boolean(
    claim &&
    claim.registry === sourceId &&
    offered.repository !== undefined &&
    offered.repository === claim.repo,
  );
}
