import { useLayoutEffect } from "react";
import { attachAccountJobs } from "@/jobs";
import { loadLayout } from "@/shell/layout/use-layout";
import { isElectron } from "@/lib/electron";
import { ServerStatusProvider } from "@/lib/ServerStatusContext";
import { ComponentSlot } from "@/shell/ActionSlot";
import { OnboardingHost } from "@/onboarding/OnboardingHost";
import { DesktopUpdateToasts } from "@/shell/DesktopUpdateToasts";
import { DesktopTrayNotice } from "@/shell/DesktopTrayNotice";
import { SafeModeNotice } from "@/shell/SafeModeNotice";
import { ColdBootStage } from "@/shell/ColdBootStage";
import { TabPortals } from "@/shell/stage/TabPortals";
import { ShellLayout } from "@/shell/ShellLayout";
import { ShellControllerProvider } from "@/shell/controller/ShellControllerProvider";
import { FrameStateSync } from "@/plugin-host/frames/FrameStateSync";
import { StepUpPromptHost } from "@/auth/StepUpPrompt";

/**
 * The signed-in app: the shell's state, the shell itself, every tab's
 * content and the pieces core always owns (overlays, onboarding).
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
  return (
    <ServerStatusProvider isAuthenticated={!!username}>
      <ShellControllerProvider username={username} onLogout={onLogout}>
        <FrameStateSync />
        <ShellLayout />
        <TabPortals />
        <ComponentSlot slotId="shell.overlay" />
        <OnboardingHost />
        <ColdBootStage />
        <SafeModeNotice />
        <StepUpPromptHost />
        {isElectron() && <DesktopUpdateToasts />}
        {isElectron() && <DesktopTrayNotice />}
      </ShellControllerProvider>
    </ServerStatusProvider>
  );
}
