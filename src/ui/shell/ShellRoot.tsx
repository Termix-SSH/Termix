import { lazy, Suspense, useLayoutEffect, useState } from "react";
import { attachAccountJobs } from "@/jobs";
import { loadLayout } from "@/shell/layout/use-layout";
import { isElectron } from "@/lib/electron";
import { ServerStatusProvider } from "@/contexts/ServerStatusContext";
import { ComponentSlot } from "@/shell/ActionSlot";
import { BorrowedSurface } from "@/components/surface/surface-scope";
import { useShell } from "@/shell/controller/shell-context";
import { BetaFeedbackAsk } from "@/shell/BetaFeedbackAsk";
import { SafeModeNotice } from "@/shell/SafeModeNotice";
import { TabPortals } from "@/shell/stage/TabPortals";
import { ShellLayout } from "@/shell/ShellLayout";
import { ShellControllerProvider } from "@/shell/controller/ShellControllerProvider";
import { FrameState } from "@/plugin-host/frames/FrameState";
import { StepUpPromptHost } from "@/auth/StepUpPromptHost";
import { IdleSignOut } from "@/auth/IdleSignOut";
import { useDeviceExtras } from "@/lib/device-extras";
import { useSettingsRequest } from "@/plugin-host/settings-request";
import { isInElectronWebView } from "@/lib/embedded-frame";
import { isFirstRunMarked } from "@/lib/stored-login";

const FirstRun = lazy(() =>
  import("@/first-run/FirstRun").then((m) => ({ default: m.FirstRun })),
);
const AppLockLook = lazy(() => import("@/shell/AppLockLook"));
const DesktopTrayNotice = lazy(() =>
  import("@/shell/DesktopTrayNotice").then((m) => ({
    default: m.DesktopTrayNotice,
  })),
);
const DesktopUpdateToasts = lazy(() =>
  import("@/shell/DesktopUpdateToasts").then((m) => ({
    default: m.DesktopUpdateToasts,
  })),
);
const DesktopSystem = lazy(() => import("@/shell/DesktopSystem"));
const DeviceExtras = lazy(() => import("@/shell/DeviceExtras"));
const SettingsRequestPrompt = lazy(
  () => import("@/plugin-host/SettingsRequestPrompt"),
);

/** Only a new account or the desktop app can get a first run. */
function FirstRunGate() {
  // Read once, since the run clears the mark while it is still open.
  const [possible] = useState(
    () => isFirstRunMarked() || (isElectron() && !isInElectronWebView()),
  );
  if (!possible) return null;
  return (
    <Suspense fallback={null}>
      <FirstRun />
    </Suspense>
  );
}

/** What features draw over the shell. Their views open in the main area. */
function ShellOverlays() {
  const activeId = useShell((shell) => shell.tabs.activeId);
  return (
    <BorrowedSurface place={activeId}>
      <ComponentSlot slotId="shell.overlay" />
    </BorrowedSurface>
  );
}

/**
 * The signed-in app: the shell's state, the shell itself, every tab's
 * content and the pieces core always owns (overlays, the first run).
 */
export function ShellRoot({
  username,
  onLogout,
}: {
  username: string;
  onLogout: (options?: { manual?: boolean }) => void;
}) {
  useLayoutEffect(attachAccountJobs, [username]);
  useLayoutEffect(() => loadLayout(username), [username]);
  const deviceExtras = useDeviceExtras();
  const settingsRequest = useSettingsRequest();
  return (
    <ServerStatusProvider isAuthenticated={!!username}>
      <ShellControllerProvider username={username} onLogout={onLogout}>
        <FrameState />
        <ShellLayout />
        <TabPortals />
        <ShellOverlays />
        <FirstRunGate />
        <SafeModeNotice />
        <StepUpPromptHost />
        <IdleSignOut onSignOut={() => onLogout({ manual: true })} />
        <BetaFeedbackAsk />
        {settingsRequest && (
          <Suspense fallback={null}>
            <SettingsRequestPrompt request={settingsRequest} />
          </Suspense>
        )}
        {deviceExtras && (
          <Suspense fallback={null}>
            <DeviceExtras />
          </Suspense>
        )}
        {isElectron() && (
          <Suspense fallback={null}>
            <AppLockLook />
            <DesktopSystem />
            <DesktopUpdateToasts />
            <DesktopTrayNotice />
          </Suspense>
        )}
      </ShellControllerProvider>
    </ServerStatusProvider>
  );
}
