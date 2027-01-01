import { updateSession } from "../../session-registry";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Pane } from "@/components/pane";
import { Button } from "@/components/button";
import { ToolStatus } from "@/shell/frame/ToolStatus";
import { DataSlot } from "@/components/data-view/DataSlot";
import { useRemoteImage } from "@/lib/remote-image";
import { RecordingMark } from "@/features/session-recording/RecordingMark";
import { SessionSharing } from "@/features/session-sharing/SessionSharing";
import { TabBarToolsButton } from "../../terminal-tools/TabBarToolsButton";
import { useBroadcast } from "../../terminal-tools/broadcast/broadcast-store";
import { dropHandlers } from "../session/uploads";
import { themeColorsFor } from "../session/terminal-options";
import type { useTerminalSession } from "./use-terminal-session";
import type { SessionProps } from "../session/session-types";
import { useSessionState } from "./use-session-state";
import { TerminalConnection } from "./TerminalConnection";
import {
  BroadcastEdge,
  SessionBroadcast,
  SessionOverlays,
} from "./SessionOverlays";
import { SessionPrompts } from "./SessionPrompts";
import { SessionCommandBox } from "./SessionCommandBox";
import { ScreenReaderOffer } from "./ScreenReaderOffer";

export function SessionView({
  session,
  env,
  dock,
  props,
}: ReturnType<typeof useTerminalSession> & {
  props: Pick<
    SessionProps,
    | "hostConfig"
    | "link"
    | "host"
    | "sessionTabId"
    | "isVisible"
    | "onClose"
    | "previewTheme"
  > & {
    splitScreen?: boolean;
    isQuickConnect?: boolean;
    onEditHost?: () => void;
    onSaveQuickConnect?: () => Promise<void>;
  };
}) {
  const { hostConfig: hc, host, sessionTabId: tabId, isVisible } = props;
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (ref.current) session.open(ref.current);
  }, [session]);
  const st = useSessionState(session, (s) => ({
    dock: s.dock,
    fitted: s.isFitted,
    repainting: s.isRepainting,
    connected: s.isConnected,
    recording: s.recording,
  }));
  useEffect(() => {
    if (tabId) updateSession(tabId, { connected: st.connected });
  }, [tabId, st.connected]);
  const { members } = useBroadcast();
  const inBroadcast = !!tabId && members.includes(tabId);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const Panel = dock.find((item) => item.actionId === st.dock?.id)?.component;
  const image = env.config.backgroundImage || "";
  const src = useRemoteImage(image, "/plugins/ssh-terminal/image");
  // This render's values: the session only gets them after commit.
  const background = themeColorsFor(env, props.previewTheme).background;
  const backgroundColor = image ? "transparent" : background;
  return (
    <div className="flex h-full min-w-0">
      <div className="flex min-w-0 flex-1 flex-col">
        <SessionBroadcast session={session} inBroadcast={inBroadcast} />
        <div
          className="relative min-h-0 flex-1 bg-cover bg-center bg-no-repeat"
          data-check-bg="skip"
          style={{
            backgroundColor,
            backgroundImage: src ? `url("${src}")` : undefined,
          }}
          {...(props.link ? {} : dropHandlers(session))}
        >
          {image && (
            <div
              className="pointer-events-none absolute inset-0"
              style={{
                backgroundColor: background,
                opacity: 1 - (env.config.backgroundImageOpacity ?? 0.15),
              }}
            />
          )}
          <ScreenReaderOffer />
          <div
            ref={ref}
            dir="ltr"
            className="relative h-full w-full"
            style={{
              pointerEvents: isVisible ? "auto" : "none",
              visibility: st.fitted && !st.repainting ? "visible" : "hidden",
            }}
            onClick={() => {
              // The click that opened a link leaves the focus to its question.
              if (!props.splitScreen && !session.state.linkDialog)
                session.term?.focus();
            }}
          />
          <TerminalConnection
            session={session}
            onClose={props.onClose}
            onEditHost={props.onEditHost}
          />
          <SessionOverlays
            session={session}
            backgroundColor={backgroundColor}
          />
          <SessionPrompts
            session={session}
            backgroundColor={backgroundColor}
            inBroadcast={inBroadcast}
          />
          <BroadcastEdge on={inBroadcast} />
          {st.connected && (
            <RecordingMark recording={st.recording} tabId={tabId} />
          )}
          <SessionSharing
            target={st.connected ? session.slotApi.getShareTarget() : null}
            host={host}
            tabId={tabId}
          />
        </div>
        <SessionCommandBox session={session} inBroadcast={inBroadcast} />
      </div>
      {Panel && st.dock && (
        <Pane edge="start" className="flex w-side-list max-w-full flex-col">
          <Panel
            host={host}
            hostId={hc.id}
            hostLabel={`${hc.username}@${hc.name || hc.ip}`}
            panelProps={st.dock.props}
            placed
            onClose={() => session.closeDock()}
            onRunInTerminal={(cmd: string) => session.runCommand(cmd)}
          />
        </Pane>
      )}
      {st.connected && (
        <ToolStatus tabId={tabId}>
          {props.isQuickConnect && !saved && props.onSaveQuickConnect && (
            <Button
              size="sm"
              disabled={saving}
              onClick={async () => {
                setSaving(true);
                try {
                  await props.onSaveQuickConnect?.();
                  setSaved(true);
                } catch {
                  /* The shell reports save failures. */
                } finally {
                  setSaving(false);
                }
              }}
            >
              {env.t("hosts.addHost")}
            </Button>
          )}
          {props.link && tabId && (
            <TabBarToolsButton targetTab={{ id: tabId }} />
          )}
          {host && (
            <DataSlot
              slotId="terminal.toolbarStatus"
              rowKey={tabId ?? String(host.id)}
              when={{ host }}
              context={{
                hostId: Number(host.id),
                host,
                isConnected: st.connected,
                active: isVisible,
              }}
              layout="inline"
            />
          )}
        </ToolStatus>
      )}
    </div>
  );
}
