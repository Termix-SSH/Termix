import React, { useMemo } from "react";
import { KebabHorizontalIcon } from "@/components/icons";
import { Button, ButtonGroup } from "@/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import { ActionRow } from "@/components/pane";
import { useIsMobile } from "@/hooks/use-mobile";
import type { SessionRecording } from "@/types/session-recording/live";
import { useSessionRecording } from "./session-actions.ts";
import { useTranslation } from "@/app-api";
import type {
  GuacamoleDisplayHandle,
  GuacamoleTouchMode,
} from "./GuacamoleDisplay.tsx";
import type { SessionChoices, SessionLimits } from "./guacamole-api.ts";
import {
  detectRuntimeMetaKeyFamily,
  metaKeyLabels,
  type MetaKeyFamily,
} from "./guacamole-meta-key.ts";
import {
  KEY_ITEM_IDS,
  SHARE_ITEM,
  useToolbarItems,
  type ToolbarItemInfo,
  type ToolbarProtocol,
} from "./toolbar-items.ts";
import type { RustdeskDisplays } from "./rustdesk-video";
import { fileCount } from "./copied-files.ts";
import { useMonitorWindows, type MonitorWindows } from "./monitor-windows.ts";
import type { CopiedFiles } from "./session-clipboard.ts";
import {
  DEFAULT_TOOLBAR_SETTINGS,
  visibleButtons,
  type ToolbarSettings,
} from "./toolbar-settings.ts";
import { useStickyKeys } from "./toolbar-keys.ts";
import {
  actionEntry,
  canOpenMonitors,
  keyEntries,
  oneEntry,
  pictureEntries,
  sessionEntries,
  type Entry,
} from "./toolbar-entries.ts";
import { BarButton, MenuEntry } from "./ToolbarEntry.tsx";
import { ToolbarEnd } from "./ToolbarEnd.tsx";
import { useToolbarActions } from "./use-toolbar-actions.ts";
import { useToolbarFit } from "./use-toolbar-fit.ts";

interface GuacamoleToolbarProps {
  displayRef: React.RefObject<GuacamoleDisplayHandle | null>;
  protocol: ToolbarProtocol;
  settings?: ToolbarSettings;
  touchMode?: GuacamoleTouchMode | null;
  /** The device's monitors, when RustDesk listed them. */
  displays?: RustdeskDisplays | null;
  /** The extra windows an RDP session can have as monitors. */
  monitorWindows?: MonitorWindows;
  /** Files that were copied in the session. */
  copiedFiles?: CopiedFiles | null;
  hasFilesystem?: boolean;
  fileBrowserOpen?: boolean;
  onToggleFileBrowser?: () => void;
  onTouchModeChange?: (mode: GuacamoleTouchMode) => void;
  /** The session only watches: input is dropped on the server. */
  viewOnly?: boolean;
  onToggleViewOnly?: () => void;
  zoom?: number;
  metaKeyFamily?: MetaKeyFamily;
  /** Quality and sound for this connection. Changing them reconnects. */
  choices?: SessionChoices;
  onChoicesChange?: (choices: SessionChoices) => void;
  fullscreen?: boolean;
  onToggleFullscreen?: () => void;
  /** Floats as a small box over the picture (full screen). */
  floating?: boolean;
  /** This computer's microphone: whether it is on, and its switch. */
  microphone?: React.ReactNode;
  /** Ends the session and leaves a Reconnect card. */
  onDisconnect?: () => void;
  /** Opens the Share dialog, when this session can be shared. */
  onShare?: () => void;
  /** Handed to "remote-desktop.toolbar" actions. */
  slotContext?: RemoteDesktopToolbarContext;
  /** What the session itself says about its recording. */
  recordingState?: SessionRecording | null;
  /** Names a saved screenshot. */
  host?: string;
  /** A screenshot is a copy or a download, so it follows those limits. */
  limits?: Pick<SessionLimits, "copy" | "download">;
}

const NO_LIMITS = { copy: true, download: true };

/** What a "remote-desktop.toolbar" action is invoked with. */
interface RemoteDesktopToolbarContext {
  hostId: number;
  /** The engine's connection id, once the session is up. */
  sessionId: string | null;
  protocol: ToolbarProtocol;
  tabInstanceId?: string;
  /** The backend the session runs on. */
  origin?: "local" | "remote";
  /** Docks a "remote-desktop.sidePanel" contribution beside the display. */
  openSidePanel?: (id: string, props?: Record<string, unknown>) => void;
}

/**
 * The session bar: one action row above or below the picture, or a small
 * floating box over it in full screen. Buttons that do not fit move into More.
 */
export const GuacamoleToolbar: React.FC<GuacamoleToolbarProps> = ({
  displayRef,
  protocol,
  settings = DEFAULT_TOOLBAR_SETTINGS,
  touchMode,
  displays,
  monitorWindows,
  copiedFiles,
  hasFilesystem = false,
  fileBrowserOpen = false,
  onToggleFileBrowser,
  viewOnly = false,
  onToggleViewOnly,
  onTouchModeChange,
  zoom = 1,
  metaKeyFamily,
  choices,
  onChoicesChange,
  fullscreen = false,
  onToggleFullscreen,
  floating = false,
  microphone,
  onDisconnect,
  onShare,
  slotContext,
  recordingState,
  host = "",
  limits = NO_LIMITS,
}) => {
  const { t } = useTranslation();
  const meta = metaKeyLabels(
    metaKeyFamily ?? detectRuntimeMetaKeyFamily(protocol),
  );
  const catalog = useToolbarItems(slotContext ? { ...slotContext } : undefined);
  const recording = useSessionRecording(
    slotContext?.origin === "remote" ? null : slotContext?.sessionId,
    recordingState,
  );
  const keys = useStickyKeys(displayRef);
  const actions = useToolbarActions({
    displayRef,
    protocol,
    host,
    keys,
    recording,
    monitorWindows,
  });

  const monitors = displays?.list ?? [];
  const windowed = useMonitorWindows(monitorWindows);
  const phone = useIsMobile();
  const openable = canOpenMonitors(windowed, viewOnly, phone);
  const copiedCount = copiedFiles ? fileCount(copiedFiles) : 0;

  const fitsSession = (item: ToolbarItemInfo) => {
    // The stream page takes its own input, so no button here can reach it.
    if (protocol === "moonlight") return false;
    if (item.protocols && !item.protocols.includes(protocol)) return false;
    if (item.id === "files") return hasFilesystem && !!onToggleFileBrowser;
    if (item.id === "monitors") return monitors.length > 1 || openable;
    if (item.id === "copiedFiles") return copiedCount > 0;
    if (item.id === "viewOnly") return !!onToggleViewOnly;
    if (item.id === "paste" || item.id === "typeClipboard") return !viewOnly;
    if (item.id === "screenshot") return limits.copy || limits.download;
    if (item.id === "record") return recording.available;
    if (item.id === SHARE_ITEM) return !!onShare;
    if (item.id === "touchMode")
      return touchMode != null && !!onTouchModeChange;
    if (item.id === "softKeyboard") return touchMode != null;
    return true;
  };

  const items = useMemo(
    () => visibleButtons(catalog, settings.buttons).filter(fitsSession),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fitsSession only reads what is listed
    [
      catalog,
      settings.buttons,
      protocol,
      hasFilesystem,
      monitors.length,
      openable,
      copiedCount,
      onToggleFileBrowser,
      onToggleViewOnly,
      viewOnly,
      touchMode,
      onTouchModeChange,
      recording.available,
      onShare,
      limits.copy,
      limits.download,
    ],
  );

  /** What one bar item does, as entries. */
  const entriesOf = (item: ToolbarItemInfo): Entry[] => {
    if (item.id === "keys") {
      return oneEntry(item, t, {
        children: catalog
          .filter((other) => KEY_ITEM_IDS.includes(other.id))
          .filter(fitsSession)
          .flatMap(entriesOf),
      });
    }
    return (
      keyEntries(item, { t, protocol, meta, keys }) ??
      sessionEntries(item, {
        t,
        displayRef,
        actions,
        viewOnly,
        onToggleViewOnly,
        fileBrowserOpen,
        onToggleFileBrowser,
        copiedFiles,
        copiedCount,
        recording,
        onShare,
        touchMode,
        onTouchModeChange,
      }) ??
      pictureEntries(item, {
        t,
        displayRef,
        actions,
        zoom,
        limits,
        displays,
        monitorWindows,
        windowed,
        canOpenMonitors: openable,
      }) ??
      actionEntry(item, t, slotContext)
    );
  };

  const menuSide = floating || settings.position === "top" ? "bottom" : "top";

  // Items with more than one button (zoom, modifiers, arrows) join into one
  // group, so related keys read as one control.
  const renderItem = (item: ToolbarItemInfo, labeled: boolean) => {
    const entries = entriesOf(item);
    const buttons = entries.map((entry) => (
      <BarButton
        key={entry.key}
        entry={entry}
        labeled={labeled}
        menuSide={menuSide}
        phone={phone}
      />
    ));
    return (
      <span key={item.id} data-toolbar-item={item.id} className="flex shrink-0">
        {entries.length > 1 ? (
          <ButtonGroup label={t(item.titleKey)}>{buttons}</ButtonGroup>
        ) : (
          buttons
        )}
      </span>
    );
  };

  const { rowRef, labeledRef, iconRef, labeled, shown, overflow } =
    useToolbarFit(
      items,
      settings.labels,
      [
        t("remoteDesktop.toolbar.more"),
        zoom,
        [...keys.latched],
        meta.short,
        copiedCount,
      ].join("|"),
    );

  const moreButton = (
    <Button
      type="button"
      size="icon"
      aria-label={t("remoteDesktop.toolbar.more")}
    >
      <KebabHorizontalIcon />
    </Button>
  );

  const measureRow = (labeled: boolean, ref: React.Ref<HTMLDivElement>) => (
    <div
      ref={ref}
      data-toolbar-measure={labeled ? "labeled" : "icons"}
      aria-hidden="true"
      // Measured only: never clickable, never in the tab order.
      inert
      className="pointer-events-none invisible absolute inset-s-0 top-0 flex whitespace-nowrap"
    >
      {items.map((item) => renderItem(item, labeled))}
      {moreButton}
    </div>
  );

  return (
    <ActionRow
      data-remote-toolbar
      data-position={floating ? "floating" : settings.position}
      aria-label={t("remoteDesktop.toolbar.label")}
      floating={floating}
      edge={settings.position === "bottom" ? "top" : "none"}
      // Clicks must not move focus off the session's keyboard.
      onMouseDown={(event) => event.preventDefault()}
      className="relative z-20 w-full"
      end={
        <ToolbarEnd
          protocol={protocol}
          menuSide={menuSide}
          microphone={microphone}
          choices={choices}
          onChoicesChange={onChoicesChange}
          fullscreen={fullscreen}
          onToggleFullscreen={onToggleFullscreen}
          onDisconnect={onDisconnect}
        />
      }
    >
      <div
        ref={rowRef}
        data-toolbar-buttons
        className="relative flex min-w-0 flex-1 items-center gap-2 overflow-hidden"
      >
        {measureRow(true, labeledRef)}
        {measureRow(false, iconRef)}
        {shown.map((item) => renderItem(item, labeled))}
        {overflow.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>{moreButton}</DropdownMenuTrigger>
            <DropdownMenuContent side={menuSide} align="end">
              {overflow.map((item, index) => (
                <React.Fragment key={item.id}>
                  {index > 0 && <DropdownMenuSeparator />}
                  {entriesOf(item).map((entry) => (
                    <MenuEntry key={entry.key} entry={entry} phone={phone} />
                  ))}
                </React.Fragment>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </ActionRow>
  );
};
