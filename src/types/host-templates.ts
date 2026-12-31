/**
 * A host template is one host's setup, copied once into each new host made
 * from it. Name, address, passwords and keys are never part of it.
 */

/** A link the setup had to something that is gone or no longer shared. */
export type MissingTemplateLink = "credential" | "jumpHosts" | "parentHost";

export interface HostTemplate {
  id: number;
  syncId: string;
  name: string;
  /** In the shape of a host body, with only what the host set itself. */
  setup: Record<string, unknown>;
  missing: MissingTemplateLink[];
}

export const MAX_HOST_TEMPLATES = 100;
export const MAX_HOST_TEMPLATE_NAME = 64;
/** MySQL's text column holds 65,535 bytes. */
export const MAX_HOST_TEMPLATE_BYTES = 60_000;

/** The trimmed name, or null when it is empty or too long. */
export function templateName(input: unknown): string | null {
  const name = typeof input === "string" ? input.trim() : "";
  return name && name.length <= MAX_HOST_TEMPLATE_NAME ? name : null;
}
