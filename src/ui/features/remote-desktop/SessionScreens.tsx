import type React from "react";
import { useTabs, useTranslation } from "@/app-api";
import { ConnectVerifyPrompt } from "@/auth/StepUpPrompt";
import { asksForFactor } from "@/auth/step-up.ts";
import { Button } from "@/components/button";
import { ConnectionScreen } from "@/components/connection/ConnectionScreen";
import { ShieldIcon } from "@/components/icons";
import { Pane } from "@/components/pane";
import { SessionSharing } from "@/features/session-sharing/SessionSharing";
import type { ShareTarget } from "@/features/session-sharing/sharing-store";
import { RecordingMark } from "@/features/session-recording/RecordingMark";
import { WakeButton } from "@/features/wake-on-lan/WakeButton";
import { CheckButton } from "@/hosts/check/CheckButton";
import type { SessionRecording } from "@/types/session-recording/live";
import { GatewayPrompt } from "./GatewayPrompt.tsx";
import type { GatewayQuestion } from "./gateway-question.ts";
import type { GuacamoleConfig, Protocol } from "./host-remote";
import { MicrophoneMark } from "./MicrophoneMark.tsx";
import { RemoteLoginPrompt, type PromptedLogin } from "./RemoteLoginPrompt.tsx";
import {
  RustdeskLoginPrompt,
  type RustdeskPrompt,
} from "./RustdeskLoginPrompt.tsx";
import type { SessionMicrophone } from "./session-microphone.ts";

interface SessionStartScreenProps {
  hostId: number;
  hostName: string;
  message: string;
  detail: string;
  error: string | null;
  /** The request tab a connect policy named, "" for none, null if allowed. */
  accessTab: string | null;
  accessVerify: boolean;
  retry?: {
    attempt: number;
    maxAttempts: number;
    nextRetryInMs: number | null;
  };
  /** Wake and reachability buttons, for a host Termix connects to itself. */
  hostActions?: boolean;
  onAccessTab: (tab: string | null) => void;
  onReconnect: () => void;
  onEditHost?: () => void;
  onClose?: () => void;
}

/** What a session shows before it has a token: waiting, or why it has none. */
export function SessionStartScreen({
  hostId,
  hostName,
  message,
  detail,
  error,
  accessTab,
  accessVerify,
  retry,
  hostActions = true,
  onAccessTab,
  onReconnect,
  onEditHost,
  onClose,
}: SessionStartScreenProps) {
  const { t } = useTranslation();
  const tabs = useTabs();
  const askFactor = asksForFactor({
    requestTab: accessTab,
    requestKind: accessVerify ? "verify" : undefined,
  });
  return (
    <Pane className="relative h-full w-full">
      {askFactor && (
        <ConnectVerifyPrompt
          onVerified={() => {
            onAccessTab(null);
            onReconnect();
          }}
          // Empty keeps it from trying again on its own.
          onCancel={() => onAccessTab("")}
        />
      )}
      <ConnectionScreen
        status={error ? "error" : "connecting"}
        host={hostName}
        message={message}
        detail={detail}
        errorDetail={error}
        attempt={retry?.attempt}
        maxAttempts={retry?.maxAttempts}
        nextRetryInMs={retry?.nextRetryInMs}
        onManualRetry={() => {
          onAccessTab(null);
          onReconnect();
        }}
        onEditHost={accessTab ? undefined : onEditHost}
        noAnswerAction={
          hostActions &&
          !accessTab &&
          !!hostId && <WakeButton hostId={hostId} />
        }
        checkAction={
          hostActions && <CheckButton hostId={hostId} hidden={!!accessTab} />
        }
        onClose={onClose}
        extraActions={
          accessTab ? (
            <Button
              onClick={() =>
                tabs.openSingletonTab(accessTab, { data: { hostId } })
              }
            >
              <ShieldIcon />
              {t(
                accessVerify
                  ? "remoteDesktop.verifyAccess"
                  : "remoteDesktop.requestAccess",
              )}
            </Button>
          ) : undefined
        }
      />
    </Pane>
  );
}

interface SessionPromptsProps {
  hostName: string;
  loginOpen: boolean;
  loginPrefill: Partial<React.ComponentProps<typeof RemoteLoginPrompt>>;
  onLogin: (login: PromptedLogin) => void;
  rustdesk: RustdeskPrompt | null;
  onRustdesk: (prompt: RustdeskPrompt, value: string) => void;
  gateway: GatewayQuestion | null;
  onGateway: (question: GatewayQuestion) => void;
  onCancel: () => void;
}

/** Whatever the session has to ask before it can go on. */
export function SessionPrompts({
  hostName,
  loginOpen,
  loginPrefill,
  onLogin,
  rustdesk,
  onRustdesk,
  gateway,
  onGateway,
  onCancel,
}: SessionPromptsProps) {
  return (
    <Pane className="relative h-full w-full">
      {loginOpen ? (
        <RemoteLoginPrompt
          {...loginPrefill}
          host={hostName}
          onSubmit={onLogin}
          onCancel={onCancel}
        />
      ) : rustdesk ? (
        <RustdeskLoginPrompt
          prompt={rustdesk}
          onSubmit={(value) => onRustdesk(rustdesk, value)}
          onCancel={onCancel}
        />
      ) : (
        gateway && (
          <GatewayPrompt
            question={gateway}
            onAccept={() => onGateway(gateway)}
            onCancel={onCancel}
          />
        )
      )}
    </Pane>
  );
}

interface SessionOverlaysProps {
  hostId: number;
  hostName: string;
  message: string;
  detail: string;
  ready: boolean;
  connectionError: string | null;
  recording: SessionRecording | null;
  microphone: SessionMicrophone;
  protocol: Protocol;
  config: GuacamoleConfig;
  hasToolbar: boolean;
  floating: boolean;
  fullscreen: boolean;
  tabId?: string;
  shareTarget: ShareTarget | null;
  host: React.ComponentProps<typeof SessionSharing>["host"];
  onReconnect: () => void;
  onLeaveFullscreen: () => void;
  onEditHost?: () => void;
  onClose?: () => void;
}

/** What lies over the picture: its connection state and its marks. */
export function SessionOverlays({
  hostId,
  hostName,
  message,
  detail,
  ready,
  connectionError,
  recording,
  microphone,
  protocol,
  config,
  hasToolbar,
  floating,
  fullscreen,
  tabId,
  shareTarget,
  host,
  onReconnect,
  onLeaveFullscreen,
  onEditHost,
  onClose,
}: SessionOverlaysProps) {
  return (
    <>
      {(!ready || connectionError) && (
        <ConnectionScreen
          overlay
          status={connectionError ? "error" : "connecting"}
          host={hostName}
          message={message}
          detail={detail}
          errorDetail={connectionError}
          onManualRetry={onReconnect}
          onEditHost={onEditHost}
          noAnswerAction={!!hostId && <WakeButton hostId={hostId} />}
          checkAction={<CheckButton hostId={hostId} />}
          onClose={onClose}
        />
      )}
      {ready && !connectionError && (
        <RecordingMark
          recording={recording}
          tabId={tabId}
          barHidden={fullscreen}
        />
      )}
      <MicrophoneMark
        microphone={microphone}
        protocol={protocol}
        config={config}
        hasToolbar={hasToolbar}
        floating={floating}
        tabId={tabId}
        barHidden={fullscreen}
        below={!!recording}
      />
      <SessionSharing
        target={shareTarget}
        host={host}
        tabId={tabId}
        barHidden={fullscreen}
        leaveFullscreen={onLeaveFullscreen}
      />
    </>
  );
}
