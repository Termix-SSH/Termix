import { createListeners } from "@/lib/listeners";

export type Section = "inbox" | "channels" | "rules" | "maintenance";

/** Lets an action open the tab on a given section. */
export function createSectionRequests() {
  let pending: Section | null = null;
  /** An alert to show, such as one tapped in a notification. */
  let item: number | null = null;
  const listeners = createListeners<[section: Section]>();
  return {
    request(section: Section) {
      pending = section;
      listeners.emit(section);
    },
    take(): Section | null {
      const section = pending;
      pending = null;
      return section;
    },
    requestItem(id: number) {
      item = id;
      pending = "inbox";
      listeners.emit("inbox");
    },
    takeItem(): number | null {
      const id = item;
      item = null;
      return id;
    },
    subscribe: listeners.subscribe,
  };
}

export type SectionRequests = ReturnType<typeof createSectionRequests>;
