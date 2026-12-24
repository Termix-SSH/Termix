export interface RolePair {
  group: string;
  role: string;
}

function readPair(text: string): RolePair | null {
  // The last colon, so a group name may have one.
  const separator = text.lastIndexOf(":");
  if (separator <= 0) return null;
  const group = text.slice(0, separator).trim();
  const role = text.slice(separator + 1).trim();
  return group && role ? { group, role } : null;
}

/**
 * Reads the group roles of a sign in form: one `group:role` per line. A line
 * where every comma separated part is a pair counts as several, the way
 * OIDC_ROLE_MAP is written. Any other comma belongs to the group, like a DN.
 */
export function readRoleMap(text: string | null | undefined): {
  pairs: RolePair[];
  bad: string[];
} {
  const pairs: RolePair[] = [];
  const bad: string[] = [];
  for (const line of (text ?? "").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const parts = trimmed.split(",").filter((part) => part.trim());
    const several = parts.map((part) => readPair(part.trim()));
    const one = readPair(trimmed);
    if (several.length > 1 && several.every((pair) => pair !== null)) {
      pairs.push(...(several as RolePair[]));
    } else if (one) {
      pairs.push(one);
    } else {
      bad.push(trimmed);
    }
  }
  return { pairs, bad };
}
