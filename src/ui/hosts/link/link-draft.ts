import type { HostDraft } from "@/app-api";
import { requestManage } from "@/manage/manage-requests";
import { parseHostLink } from "@/types/host-link";

/** A draft from an add host link, which says more than a plugin's draft. */
export interface LinkedHostDraft extends HostDraft {
  tags?: string[];
  /** "ssh" or a host protocol id. */
  protocol?: string;
}

/**
 * Opens the add host form filled from a link or page fragment. Nothing is
 * saved or connected until the person does it. False for anything else.
 */
export function openHostLink(raw: string): boolean {
  const link = parseHostLink(raw);
  if (!link) return false;
  const draft: LinkedHostDraft = {
    name: link.name,
    ip: link.address,
    port: link.port,
    username: link.username || undefined,
    tags: link.tags,
    protocol: link.protocol,
  };
  requestManage({ kind: "host", hostId: null, draft });
  return true;
}
