import type { Host } from "@/types/ui-types";

/**
 * Walks parentHostId to collect every descendant id of `hostId`, so a host
 * can never be assigned under its own descendant (which would form a cycle).
 * Mirrors the ancestor-walk cycle guard used server-side and in buildHostTree.
 */
export function collectDescendantIds(
  hostId: string,
  hosts: Host[],
): Set<string> {
  const childrenByParent = new Map<string, string[]>();
  for (const h of hosts) {
    if (!h.parentHostId) continue;
    const list = childrenByParent.get(h.parentHostId) ?? [];
    list.push(h.id);
    childrenByParent.set(h.parentHostId, list);
  }

  const out = new Set<string>();
  const stack = [...(childrenByParent.get(hostId) ?? [])];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (out.has(id)) continue;
    out.add(id);
    stack.push(...(childrenByParent.get(id) ?? []));
  }
  return out;
}
