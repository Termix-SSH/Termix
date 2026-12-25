/** A pointer to a secret in a password manager, like op://vault/item/field. */
const MANAGER_REFERENCE =
  /^(?:op|bws|bw|vault|infisical|kdbx|aws-sm|azkv|gcpsm):\/\//i;

export function isSecretManagerReference(value: unknown): boolean {
  return typeof value === "string" && MANAGER_REFERENCE.test(value.trim());
}
