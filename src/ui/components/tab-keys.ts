import type React from "react";
import { inlineSign } from "@/i18n/direction";

/** Arrow keys, Home and End move between the tabs of a tab list. */
export function moveBetweenTabs(event: React.KeyboardEvent<HTMLElement>) {
  const list = event.currentTarget;
  const from = (event.target as HTMLElement).closest<HTMLElement>("[role=tab]");
  if (!from || from !== event.target || event.defaultPrevented) return;
  if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
  const tabs = [...list.querySelectorAll<HTMLElement>("[role=tab]")];
  const at = tabs.indexOf(from);
  const ahead = list.getAttribute("aria-orientation") === "vertical";
  const step = inlineSign();
  const to =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? tabs.length - 1
        : event.key === (ahead ? "ArrowDown" : "ArrowRight")
          ? at + (ahead ? 1 : step)
          : event.key === (ahead ? "ArrowUp" : "ArrowLeft")
            ? at - (ahead ? 1 : step)
            : null;
  if (to === null) return;
  event.preventDefault();
  tabs[(to + tabs.length) % tabs.length].focus();
}
