import { isElectron } from "@/lib/electron";
import type { OpenedPage } from "./api";
import { mayOpenDirectly } from "./cookie-site";
import type { FrameProblem } from "./use-page-frame";

/** Why a page the browser gets itself can't be shown in this tab. */
function directProblem(url: string): "sameSite" | "mixed" | undefined {
  if (!isElectron() && !mayOpenDirectly(url)) return "sameSite";
  return window.location.protocol === "https:" && url.startsWith("http:")
    ? "mixed"
    : undefined;
}

/** What stands in the way of showing the page, if anything does. */
export function stuckOn(opened: OpenedPage, reported: FrameProblem | null) {
  if (opened.mode === "direct") return directProblem(opened.url);
  const problem = reported?.problem;
  // Both are handled by asking again, the frame stays.
  return problem === "login" || problem === "expired" ? undefined : problem;
}
