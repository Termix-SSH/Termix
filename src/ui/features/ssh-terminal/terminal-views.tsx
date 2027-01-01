import { lazy, Suspense } from "react";
import type { StandaloneViewProps, TabProps } from "@/app-api";
import { warmFirst } from "@/lib/lazy-part";

/** All the code of a terminal at once: in steps, a slow line waits for each. */
async function loadTerminalCode() {
  const [tab] = await Promise.all([
    import("./TerminalTabWithRegistry"),
    import("./terminal/Terminal"),
    import("./terminal/command-history/CommandHistoryContext"),
    import("./terminal/terminal-renderers"),
  ]);
  return tab;
}
warmFirst(loadTerminalCode);

export const TerminalTabWithRegistry = lazy(() =>
  loadTerminalCode().then((m) => ({ default: m.TerminalTabWithRegistry })),
);
export const SessionsCard = lazy(() =>
  import("./SessionsCard").then((m) => ({ default: m.SessionsCard })),
);
export const HistoryPanel = lazy(() =>
  import("./history/HistoryPanel").then((m) => ({ default: m.HistoryPanel })),
);
export const TouchInputSettings = lazy(() =>
  import("./settings/TouchInputSettings").then((m) => ({
    default: m.TouchInputSettings,
  })),
);
export const ImageStorageTest = lazy(() =>
  import("./settings/ImageStorageTest").then((m) => ({
    default: m.ImageStorageTest,
  })),
);
export const HostTerminalSection = lazy(() =>
  import("./settings/HostTerminalSection").then((m) => ({
    default: m.HostTerminalSection,
  })),
);
export const MacrosPanel = lazy(() =>
  import("./macros/MacrosPanel").then((m) => ({ default: m.MacrosPanel })),
);
export const TerminalPreview = lazy(() =>
  import("./look/TerminalPreview").then((m) => ({
    default: m.TerminalPreview,
  })),
);
const TerminalApp = lazy(() => import("./terminal/TerminalApp"));
export const SharedTerminal = lazy(() =>
  import("./terminal/SharedTerminal").then((m) => ({
    default: m.SharedTerminal,
  })),
);

const LocalTerminal = lazy(() =>
  import("./local-terminal/LocalTerminal").then((m) => ({
    default: m.LocalTerminal,
  })),
);

/** `?view=terminal` full-screen links. */
export function TerminalStandalone({ hostId, params }: StandaloneViewProps) {
  const sessionId = params.get("sessionId");
  const instanceId = params.get("instanceId");
  return (
    <TerminalApp
      hostId={hostId}
      moved={
        params.get("popout") === "1" && sessionId && instanceId
          ? { sessionId, instanceId }
          : undefined
      }
      tmuxSession={params.get("tmuxSession") ?? undefined}
    />
  );
}

/** The desktop app's own shell, one tab per open. */
export function LocalTerminalTab({
  tab,
  isVisible,
  isFocusedPane,
  label,
  shell,
}: TabProps) {
  return (
    <Suspense fallback={null}>
      <LocalTerminal
        instanceId={(tab.instanceId as string | undefined) ?? tab.id}
        isVisible={isVisible}
        sessionId={tab.id}
        isFocusedPane={isFocusedPane}
        label={label}
        onClose={() => shell.closeTab(tab.id)}
      />
    </Suspense>
  );
}
