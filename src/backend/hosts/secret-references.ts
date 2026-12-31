import { isSecretManagerReference } from "../../types/secret-reference.js";

/**
 * The fields of a row that point at a secret manager instead of holding the
 * secret. A reference is not a secret, so its owner may read it back.
 */
export function secretReferences(
  row: Record<string, unknown>,
  fields: readonly string[],
): { secretRefs?: Record<string, string> } {
  const found = fields.flatMap((field) => {
    const value = row[field];
    return typeof value === "string" && isSecretManagerReference(value)
      ? [[field, value] as const]
      : [];
  });
  return found.length > 0 ? { secretRefs: Object.fromEntries(found) } : {};
}
