import { lazy, Suspense, useCallback, useRef } from "react";
import { useThemePreview } from "../look/theme-preview";
import { TerminalIcon } from "@/components/icons";
import type { TerminalHandle, TerminalHostConfig } from "./Terminal";
import { LoadingState } from "@/components/loading-state";
import { useIsMobile } from "@/hooks/use-mobile";
import { useTranslation, invokeAction, type TabProps } from "@/app-api";
import type { Host } from "../types";
import { hostTerminalValues } from "../terminal-settings";
import { tmuxAttachCommand } from "./tmux-attach-command";
import { assignRef } from "../lib/assign-ref";
import { readHostTerminalSettings } from "../../../../types/ssh-terminal/terminal-settings";

import { kit } from "@/components/kit-looks";
/** The session fields the shell keeps on a terminal tab. */
interface TerminalTabRecord {
  id: string;
  instanceId?: string;
  restoredSessionId?: string | null;
  joinSharedSessionId?: string | null;
  joinShareId?: string | null;
  initialFilePath?: string;
  data?: {
    tmuxSession?: string;
    initialPath?: string;
    joinSharedSessionId?: string | null;
    joinShareId?: string | null;
    /** A session already open on the server, such as one a model opened. */
    attachSessionId?: string;
  };
}

const CommandHistoryProvider = lazy(() =>
  import("./command-history/CommandHistoryContext").then((m) => ({
    default: m.CommandHistoryProvider,
  })),
);
const loadTerminal = () =>
  import("./Terminal").then((m) => ({ default: m.Terminal }));
const TerminalFeature = lazy(loadTerminal);
const MobileTerminalKeyboard = lazy(() =>
  import("./MobileTerminalKeyboard").then((m) => ({
    default: m.MobileTerminalKeyboard,
  })),
);

function TabChunkFallback() {
  return (
    <div className={`flex h-full w-full ${kit.content}`}>
      <LoadingState />
    </div>
  );
}

/** The SSH terminal as a tab. */
export function TerminalTabContent({
  tab: tabRecord,
  host: hostRecord,
  sshHost,
  label,
  isVisible,
  isFocusedPane,
  inSplit = false,
  handleRef,
  shell,
}: TabProps) {
  const tab = tabRecord as unknown as TerminalTabRecord;
  const host = hostRecord as unknown as Host | undefined;
  // Saved shell hosts use string IDs; quick-connect hosts are not editable.
  const savedHostId = /^[1-9]\d*$/.test(String(host?.id))
    ? Number(host?.id)
    : NaN;
  // editHost is on the shell from Termix 26.10.6.
  const editHost = (shell as { editHost?: (hostId: number) => void }).editHost;
  const { t } = useTranslation();
  const previewTerminalTheme = useThemePreview();
  const isMobile = useIsMobile();
  // Core may hand a callback ref, so keep our own copy for the keyboard.
  const terminalRef = useRef<TerminalHandle | null>(null);
  const setTerminal = useCallback(
    (value: TerminalHandle | null) => {
      terminalRef.current = value;
      assignRef(handleRef as React.Ref<TerminalHandle>, value);
    },
    [handleRef],
  );
  const useSshTitle = readHostTerminalSettings(
    hostTerminalValues(host),
  ).useSSHTitle;

  if (!host) {
    return (
      <div className="flex flex-col items-center justify-center flex-1 gap-3 p-6 text-center">
        <TerminalIcon className="size-icon text-fg-dim" />
        <span className="text-normal font-strong text-fg-dim">
          {t("terminal.noHostSelected")}
        </span>
      </div>
    );
  }

  return (
    <Suspense fallback={<TabChunkFallback />}>
      <CommandHistoryProvider>
        <div className="flex flex-col h-full w-full">
          <div className="flex-1 min-h-0">
            <TerminalFeature
              ref={setTerminal}
              hostConfig={
                {
                  ...sshHost,
                  sshPort: host.sshPort ?? host.port,
                  instanceId: tab.instanceId ?? tab.id,
                  restoredSessionId:
                    tab.data?.attachSessionId ?? tab.restoredSessionId ?? null,
                  joinSharedSessionId:
                    tab.data?.joinSharedSessionId ??
                    tab.joinSharedSessionId ??
                    null,
                  joinShareId: tab.data?.joinShareId ?? tab.joinShareId ?? null,
                } as unknown as TerminalHostConfig
              }
              isVisible={isVisible}
              initialPath={tab.data?.initialPath ?? tab.initialFilePath}
              executeCommand={
                typeof tab.data?.tmuxSession === "string" &&
                tab.data.tmuxSession
                  ? tmuxAttachCommand(tab.data.tmuxSession)
                  : undefined
              }
              // Ask the backend for a direct attach as well. With Auto tmux on
              // and several sessions on the host it would otherwise show the
              // session picker and never run executeCommand, which stays as
              // the fallback for a backend without the tmux service.
              tmuxAttachSession={
                typeof tab.data?.tmuxSession === "string"
                  ? tab.data.tmuxSession || undefined
                  : undefined
              }
              tmuxSession={
                typeof tab.data?.tmuxSession === "string"
                  ? tab.data.tmuxSession || undefined
                  : undefined
              }
              title={label}
              showTitle={false}
              splitScreen={inSplit}
              onClose={() => shell.closeTab(tab.id)}
              onTitleChange={
                useSshTitle
                  ? (title) => shell.renameTab(tab.id, title)
                  : undefined
              }
              previewTheme={previewTerminalTheme}
              onOpenFileInEditor={(filePath) =>
                void invokeAction("files.openEditor", host, filePath)
              }
              onOpenFileManager={(path) =>
                void invokeAction("files.openHost", host, path)
              }
              isQuickConnect={String(host.id).startsWith("quick-connect-")}
              onSaveQuickConnect={
                shell.saveQuickConnect && hostRecord?.quickConnectSavable
                  ? () => shell.saveQuickConnect!(tabRecord, hostRecord!)
                  : undefined
              }
              onEditHost={
                editHost && Number.isSafeInteger(savedHostId)
                  ? () => editHost(savedHostId)
                  : undefined
              }
              host={host}
              onOpenTab={(type) => shell.openTab(hostRecord!, type)}
              isFocusedPane={isFocusedPane}
              sessionTabId={tab.id}
            />
          </div>
          {isMobile && (
            <Suspense fallback={null}>
              <MobileTerminalKeyboard
                terminalRef={terminalRef}
                sessionId={tab.id}
                hostName={host.name || host.ip}
              />
            </Suspense>
          )}
        </div>
      </CommandHistoryProvider>
    </Suspense>
  );
}
