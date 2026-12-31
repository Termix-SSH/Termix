import type {
  AnnouncementAction,
  AnnouncementDisplay,
} from "@/../types/alerts/announcements-schema.js";
import type { AlertItem } from "@/../types/alerts/types.js";

/** The buttons an announcement carries, or null for any other alert. */
export function itemActions(item: AlertItem): AnnouncementAction[] | null {
  const raw = item.context?.actions;
  if (!Array.isArray(raw)) return null;
  return raw.filter(
    (action): action is AnnouncementAction =>
      !!action &&
      typeof action === "object" &&
      typeof action.label === "string" &&
      ((typeof action.url === "string" && /^https?:\/\//i.test(action.url)) ||
        typeof action.tab === "string"),
  );
}

export function itemDisplay(item: AlertItem): AnnouncementDisplay {
  return item.context?.display === "popup" ? "popup" : "inbox";
}
