import type { TermixApp } from "@/app-api";
import { warmLater } from "@/lib/lazy-part";
import { WIDGET_POINT, toExtension } from "./WidgetRegistry";

let app: TermixApp | null = null;
let added: Promise<void> | null = null;
/** Asked for before the feature started. */
let asked = false;

/** Lets loadWidgets add the widgets to this app. Returns the undo. */
export function startWidgets(next: TermixApp): () => void {
  app = next;
  added = null;
  if (asked) void loadWidgets().catch(() => {});
  return () => {
    if (app !== next) return;
    app = null;
    added = null;
  };
}

/**
 * Loads the built-in widgets and adds them. Most dashboards show none, so
 * their code stays out of the first load.
 */
export function loadWidgets(): Promise<void> {
  asked = true;
  const target = app;
  if (!target) return Promise.resolve();
  added ??= import("./all").then(
    ({ registeredWidgets }) => {
      if (app !== target) return;
      for (const widget of registeredWidgets())
        target.registerExtension(WIDGET_POINT, toExtension(widget));
    },
    (error: unknown) => {
      added = null;
      throw error;
    },
  );
  return added;
}

warmLater(loadWidgets);
