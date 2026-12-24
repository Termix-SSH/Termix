import { listCredentialTypes } from "../hosts/connect/auth-provider-registry.js";
import { ensureCoreSshAuthProviders } from "../hosts/connect/core-providers.js";

/** Built-in password and key, plus any type a plugin offers for credentials. */
export function getCredentialTypes(): string[] {
  ensureCoreSshAuthProviders();
  return listCredentialTypes();
}
