import type React from "react";
import {
  shareAction,
  type ShareTarget,
} from "@/features/session-sharing/sharing-store";
import { GuacamoleToolbar } from "./GuacamoleToolbar.tsx";
import { MicrophoneButton } from "./MicrophoneMark.tsx";
import type { GuacamoleConfig } from "./host-remote";
import type { SessionMicrophone } from "./session-microphone.ts";
import type { RemoteSidePanelState } from "./RemoteSidePanel";
import type { ToolbarSettings } from "./toolbar-settings.ts";

type ToolbarProps = React.ComponentProps<typeof GuacamoleToolbar>;

interface SessionToolbarProps extends Omit<
  ToolbarProps,
  | "microphone"
  | "settings"
  | "slotContext"
  | "onShare"
  | "onToggleViewOnly"
  | "onChoicesChange"
> {
  settings: ToolbarSettings;
  hostId: number;
  sessionId: string | null;
  origin: "local" | "remote";
  tabId?: string;
  microphone: SessionMicrophone;
  config: GuacamoleConfig;
  shareTarget: ShareTarget | null;
  savedHost: object | null | undefined;
  /** The server says on connect whether it can switch. */
  viewOnlySupported: boolean;
  onViewOnly: (on: boolean) => void;
  onChoices: NonNullable<ToolbarProps["onChoicesChange"]>;
  onSidePanel: (panel: RemoteSidePanelState) => void;
}

/** The toolbar with what it needs to know about this session. */
export function SessionToolbar({
  hostId,
  sessionId,
  origin,
  tabId,
  microphone,
  config,
  shareTarget,
  savedHost,
  viewOnlySupported,
  onViewOnly,
  onChoices,
  onSidePanel,
  ...props
}: SessionToolbarProps) {
  return (
    <GuacamoleToolbar
      {...props}
      microphone={
        <MicrophoneButton
          microphone={microphone}
          protocol={props.protocol}
          config={config}
          position={props.settings.position}
        />
      }
      onToggleViewOnly={
        viewOnlySupported ? () => onViewOnly(!props.viewOnly) : undefined
      }
      // A quick-connect session keeps the choices it was opened with.
      onChoicesChange={hostId === 0 ? undefined : onChoices}
      onShare={shareAction(shareTarget, savedHost)?.run}
      slotContext={{
        hostId,
        sessionId,
        protocol: props.protocol,
        tabInstanceId: tabId,
        origin,
        openSidePanel: (id: string, extra?: Record<string, unknown>) =>
          onSidePanel({ id, props: extra ?? {} }),
      }}
    />
  );
}
