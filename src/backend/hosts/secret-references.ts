/** The prefixes of the secret managers Termix knows. */
const MANAGER_REFERENCE =
  /^(?:op|bws|bw|vault|infisical|kdbx|aws-sm|azkv|gcpsm):\/\//i;

export function isSecretManagerReference(value: unknown): boolean {
  return typeof value === "string" && MANAGER_REFERENCE.test(value.trim());
}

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
