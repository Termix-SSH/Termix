import type { PluginManifest } from "@termix-ssh/plugin-sdk/manifest";
import { getErrorMessage } from "../utils/error-message.js";
import { createAuditCall } from "./audit-calls.js";
import { assertCapability } from "./permissions.js";

interface AuditOptions {
  /** Audit action suffix, e.g. "kv_set". */
  action: string;
  /** Short description of the call shape. Never a value. */
  details?: () => string;
  /**
   * Audit only the first success. For handles plugins fetch before every
   * query, which would fill the audit log with one row per call.
   */
  once?: boolean;
}

/**
 * Wraps a privileged function in the capability check and the audit line.
 *
 * The check runs before the call and the audit after. A denied call is still
 * recorded, by assertCapability: "tried and was refused" is exactly the thing
 * worth seeing.
 */
export function guarded<Args extends unknown[], Result>(
  manifest: PluginManifest,
  capability: string,
  fn: (...args: Args) => Promise<Result>,
  options: AuditOptions,
): (...args: Args) => Promise<Result> {
  let audited = false;
  return async (...args: Args): Promise<Result> => {
    // A refusal is audited inside assertCapability, under this action.
    await assertCapability(
      manifest.id,
      capability,
      manifest.capabilities,
      options.action,
    );

    try {
      const result = await fn(...args);
      if (!options.once || !audited) {
        audited = true;
        await writeAudit(manifest, options, { success: true });
      }
      return result;
    } catch (error) {
      await writeAudit(manifest, options, {
        success: false,
        errorMessage: getErrorMessage(error),
      });
      throw error;
    }
  };
}

export function writeAudit(
  manifest: PluginManifest,
  options: AuditOptions,
  outcome: { success: boolean; errorMessage?: string },
): Promise<void> {
  return createAuditCall(manifest)(
    options.action,
    options.details?.(),
    outcome,
  );
}
