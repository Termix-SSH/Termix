import { lazy, Suspense, useLayoutEffect } from "react";
import { attachAccountJobs } from "@/jobs";
import { loadLayout } from "@/shell/layout/use-layout";
import { isElectron } from "@/lib/electron";
import { ServerStatusProvider } from "@/lib/ServerStatusContext";
import { ComponentSlot } from "@/shell/ActionSlot";
import { FirstRun } from "@/first-run/FirstRun";
import { DesktopUpdateToasts } from "@/shell/DesktopUpdateToasts";
import { BetaFeedbackAsk } from "@/shell/BetaFeedbackAsk";
import { DesktopTrayNotice } from "@/shell/DesktopTrayNotice";
import { SafeModeNotice } from "@/shell/SafeModeNotice";
import { TabPortals } from "@/shell/stage/TabPortals";
import { ShellLayout } from "@/shell/ShellLayout";
import { ShellControllerProvider } from "@/shell/controller/ShellControllerProvider";
import { FrameStateSync } from "@/plugin-host/frames/FrameStateSync";
import { StepUpPromptHost } from "@/auth/StepUpPrompt";
import { IdleSignOut } from "@/auth/IdleSignOut";
import { useDeviceExtras } from "@/lib/device-extras";

const AppLockLook = lazy(() => import("@/shell/AppLockLook"));
const DesktopSystem = lazy(() => import("@/shell/DesktopSystem"));
const DeviceExtras = lazy(() => import("@/shell/DeviceExtras"));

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
  return (
    <ServerStatusProvider isAuthenticated={!!username}>
      <ShellControllerProvider username={username} onLogout={onLogout}>
        <FrameStateSync />
        <ShellLayout />
        <TabPortals />
        <ComponentSlot slotId="shell.overlay" />
        <FirstRun />
        <SafeModeNotice />
        <StepUpPromptHost />
        <IdleSignOut onSignOut={() => onLogout({ manual: true })} />
        <BetaFeedbackAsk />
        {deviceExtras && (
          <Suspense fallback={null}>
            <DeviceExtras />
          </Suspense>
        )}
        {isElectron() && <DesktopUpdateToasts />}
        {isElectron() && <DesktopTrayNotice />}
        {isElectron() && (
          <Suspense fallback={null}>
            <AppLockLook />
            <DesktopSystem />
          </Suspense>
        )}
      </ShellControllerProvider>
    </ServerStatusProvider>
  );
}
