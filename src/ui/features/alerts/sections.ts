import { createListeners } from "@/lib/listeners";

export type Section = "inbox" | "channels" | "rules" | "maintenance";

/** Lets an action open the tab on a given section. */
export function createSectionRequests() {
  let pending: Section | null = null;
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
    subscribe: listeners.subscribe,
  };
}

export type SectionRequests = ReturnType<typeof createSectionRequests>;
