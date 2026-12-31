import type { PublicLoginMethod } from "@/api/auth-methods-api";

/** Splits the server's methods into ones under the password form and others. */
export function splitMethods(
  methods: PublicLoginMethod[],
  inlineUiIds: string[],
) {
  const inlineIds = new Set([
    ...inlineUiIds,
    ...methods.filter((m) => m.placement === "inline").map((m) => m.id),
  ]);
  return {
    inline: methods.filter((m) => inlineIds.has(m.id)),
    external: methods.filter(
      (m) => m.id !== "password" && !inlineIds.has(m.id),
    ),
  };
}
