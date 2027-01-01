import { lazy, Suspense, useEffect, useState } from "react";
import { LoadingState } from "@/components/loading-state";
import { useSubPage } from "@/components/use-sub-page";
import { TITLE_BAR_OFFSET } from "@/shell/TitleBar";
import {
  diagnosticsRequested,
  isDiagnosticsShortcut,
  OPEN_DIAGNOSTICS_EVENT,
  type OpenDiagnosticsOptions,
} from "./open-diagnostics";

import { kit } from "@/components/kit-looks";
const DiagnosticsView = lazy(() =>
  import("./DiagnosticsView").then((m) => ({ default: m.DiagnosticsView })),
);

/**
 * Draws the diagnostics page over the whole window. Core mounts it at the
 * root, so it opens from the login page, the loading screen or a broken
 * layout, and keeps what this page recorded so far.
 */
export function DiagnosticsHost() {
  const [open, setOpen] = useState<OpenDiagnosticsOptions | null>(() =>
    diagnosticsRequested() ? {} : null,
  );

  useEffect(() => {
    const onOpen = (event: Event) => {
      const detail = (event as CustomEvent<OpenDiagnosticsOptions | undefined>)
        .detail;
      setOpen({
        pluginId:
          typeof detail?.pluginId === "string" ? detail.pluginId : undefined,
      });
    };
    const onKey = (event: KeyboardEvent) => {
      if (!isDiagnosticsShortcut(event)) return;
      event.preventDefault();
      setOpen((current) => current ?? {});
    };
    window.addEventListener(OPEN_DIAGNOSTICS_EVENT, onOpen);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener(OPEN_DIAGNOSTICS_EVENT, onOpen);
      window.removeEventListener("keydown", onKey, true);
    };
  }, []);

  if (!open) return null;

  const close = () => {
    // The ?diagnostics page has no app behind it, so closing loads it.
    if (diagnosticsRequested()) {
      const url = new URL(window.location.href);
      url.searchParams.delete("diagnostics");
      window.location.replace(url.toString());
      return;
    }
    setOpen(null);
  };

  return <DiagnosticsFrame open={open} onClose={close} />;
}

function DiagnosticsFrame({
  open,
  onClose,
}: {
  open: OpenDiagnosticsOptions;
  onClose: () => void;
}) {
  const subPage = useSubPage(onClose);
  return (
    <div
      {...subPage}
      data-diagnostics-view=""
      className={`fixed inset-x-0 bottom-0 z-[1000] flex flex-col pb-[env(safe-area-inset-bottom)] outline-none ${kit.content}`}
      // Stays under the desktop title bar: its drag region would eat clicks.
      style={{ top: TITLE_BAR_OFFSET }}
    >
      <Suspense fallback={<LoadingState className="h-full" />}>
        <DiagnosticsView
          key={open.pluginId ?? ""}
          focusPluginId={open.pluginId}
          onClose={onClose}
        />
      </Suspense>
    </div>
  );
}
