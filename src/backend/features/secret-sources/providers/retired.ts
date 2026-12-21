/** Kinds the plugin had that core does not. Their rows stay in the table. */
const RETIRED = [
  { kind: "keepass", scheme: "kdbx", name: "KeePass" },
  {
    kind: "aws-secrets-manager",
    scheme: "aws-sm",
    name: "AWS Secrets Manager",
  },
  { kind: "azure-key-vault", scheme: "azkv", name: "Azure Key Vault" },
  {
    kind: "gcp-secret-manager",
    scheme: "gcpsm",
    name: "Google Cloud Secret Manager",
  },
] as const;

export const RETIRED_SCHEMES: string[] = RETIRED.map((entry) => entry.scheme);

/** Why a source of this kind, or a reference with this scheme, can't be used. */
export function retiredMessage(kindOrScheme: string): string | null {
  const entry = RETIRED.find(
    ({ kind, scheme }) => kind === kindOrScheme || scheme === kindOrScheme,
  );
  return entry
    ? `${entry.name} secret sources are no longer supported. Move the secret to 1Password, Bitwarden, HashiCorp Vault or Infisical`
    : null;
}
