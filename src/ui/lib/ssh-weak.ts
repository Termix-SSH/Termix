export type AlgorithmKind = "kex" | "hostKey" | "cipher" | "mac";

/** Why an SSH algorithm is considered weak. */
export type Weakness =
  "sha1" | "md5" | "cbc" | "oldCipher" | "smallTag" | "dss";

export function weakness(kind: AlgorithmKind, name: string): Weakness | null {
  const value = name.toLowerCase();
  if (kind === "kex") return /sha1($|-)|sha1@/.test(value) ? "sha1" : null;
  if (kind === "hostKey") {
    if (value.startsWith("ssh-dss")) return "dss";
    return value.startsWith("ssh-rsa") ? "sha1" : null;
  }
  if (kind === "cipher") {
    if (/^(3des|des|arcfour|blowfish|cast128|idea)|none/.test(value)) {
      return "oldCipher";
    }
    return /-cbc($|@)/.test(value) ? "cbc" : null;
  }
  if (value.startsWith("hmac-md5")) return "md5";
  if (value.startsWith("hmac-sha1")) return "sha1";
  return /-96($|@|-)|^umac-64/.test(value) ? "smallTag" : null;
}
