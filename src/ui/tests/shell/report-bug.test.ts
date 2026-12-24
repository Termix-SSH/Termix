import { expect, it, vi } from "vitest";
import { OPEN_DIAGNOSTICS_EVENT } from "@/diagnostics/open-diagnostics";
import { openBugReport } from "@/shell/report-bug";

it("opens the diagnostics page about Termix, not a plugin", () => {
  const opened = vi.fn();
  window.addEventListener(OPEN_DIAGNOSTICS_EVENT, opened, { once: true });
  openBugReport();
  expect((opened.mock.calls[0][0] as CustomEvent).detail).toEqual({});
});
