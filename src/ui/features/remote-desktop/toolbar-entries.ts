import type React from "react";
import {
  ArrowDownIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  ArrowUpIcon,
  DeviceMobileIcon,
  PlusIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from "@/components/icons";
import { invokeAction } from "@/app-api";
import { desktopBridge } from "@/lib/desktop-bridge";
import type {
  GuacamoleDisplayHandle,
  GuacamoleTouchMode,
} from "./GuacamoleDisplay.tsx";
import type { SessionLimits } from "./guacamole-api.ts";
import type { metaKeyLabels } from "./guacamole-meta-key.ts";
import type { MonitorWindows, useMonitorWindows } from "./monitor-windows.ts";
import type { RustdeskDisplays } from "./rustdesk-video";
import type { useSessionRecording } from "./session-actions.ts";
import type { CopiedFiles } from "./session-clipboard.ts";
import {
  ARROW_KEYS,
  FUNCTION_KEYS,
  KEYSYM,
  NAV_KEYS,
  SHARE_ITEM,
  type ToolbarItemInfo,
  type ToolbarProtocol,
} from "./toolbar-items.ts";
import type { useStickyKeys } from "./toolbar-keys.ts";
import type { useToolbarActions } from "./use-toolbar-actions.ts";

type IconType = React.ComponentType<{ className?: string }>;
type Translate = (key: string, values?: Record<string, unknown>) => string;
type Actions = ReturnType<typeof useToolbarActions>;

/**
 * One thing the bar can do. The same entry draws as a bar button and as a
 * menu item, so the bar and its More menu never disagree.
 */
export interface Entry {
  key: string;
  label: string;
  /** Tooltip, when it says more than the label. */
  title?: string;
  icon?: IconType;
  /** Short text on the bar instead of the label, like a key cap. */
  cap?: string;
  /** Only the icon on the bar, even with labels on. */
  iconOnly?: boolean;
  checked?: boolean;
  /** One choice of several, so the menu closes on it. */
  choice?: boolean;
  children?: Entry[];
  run?: () => void;
  /** Runs on pointer down, so the phone keyboard keeps the focus. */
  onPress?: boolean;
}

/** An item that is one entry, named and drawn as the catalog says. */
export function oneEntry(
  item: ToolbarItemInfo,
  t: Translate,
  entry: Partial<Entry>,
): Entry[] {
  return [{ key: item.id, label: t(item.titleKey), icon: item.icon, ...entry }];
}

const ARROW_ICONS = {
  up: ArrowUpIcon,
  left: ArrowLeftIcon,
  down: ArrowDownIcon,
  right: ArrowRightIcon,
};

const MODIFIERS = [
  { id: "ctrl", key: KEYSYM.ctrl, labelKey: "remoteDesktop.toolbar.ctrl" },
  { id: "alt", key: KEYSYM.alt, labelKey: "remoteDesktop.toolbar.alt" },
  { id: "shift", key: KEYSYM.shift, labelKey: "remoteDesktop.toolbar.shift" },
  { id: "meta", key: KEYSYM.meta, labelKey: "" },
] as const;

interface KeyContext {
  t: Translate;
  protocol: ToolbarProtocol;
  meta: ReturnType<typeof metaKeyLabels>;
  keys: ReturnType<typeof useStickyKeys>;
}

function modifierEntries({ t, protocol, meta, keys }: KeyContext): Entry[] {
  // A Mac calls the Alt key Option.
  const label = (labelKey: string) => {
    if (!labelKey) return t(meta.stickyKey);
    return protocol === "ard" && labelKey === "remoteDesktop.toolbar.alt"
      ? t("remoteDesktop.toolbar.option")
      : t(labelKey);
  };
  return MODIFIERS.map((modifier) => {
    const name = label(modifier.labelKey);
    const on = keys.latched.has(modifier.key);
    return {
      key: modifier.id,
      label: name,
      title: t(
        on
          ? "remoteDesktop.toolbar.stickyActive"
          : "remoteDesktop.toolbar.stickyInactive",
        { key: name },
      ),
      cap: name,
      checked: on,
      run: () => keys.toggleLatch(modifier.key),
    };
  });
}

/** The items that send keys. Null for any other item. */
export function keyEntries(
  item: ToolbarItemInfo,
  context: KeyContext,
): Entry[] | null {
  const { t, meta, keys } = context;
  const one = (entry: Partial<Entry>) => oneEntry(item, t, entry);
  const combo =
    (...codes: number[]) =>
    () =>
      keys.sendCombo(...codes);
  switch (item.id) {
    case "ctrlAltDel":
      return one({
        cap: "Ctrl+Alt+Del",
        run: combo(KEYSYM.ctrl, KEYSYM.alt, KEYSYM.delete),
      });
    case "lock":
      return one({
        label: t(meta.lockTooltip),
        cap: meta.lock,
        run: combo(KEYSYM.meta, KEYSYM.l),
      });
    case "forceQuit":
      return one({ run: combo(KEYSYM.meta, KEYSYM.alt, KEYSYM.escape) });
    case "macLock":
      return one({ run: combo(KEYSYM.ctrl, KEYSYM.meta, KEYSYM.q) });
    case "spotlight":
      return one({ run: combo(KEYSYM.meta, KEYSYM.space) });
    case "metaKey":
      return one({
        label: t(meta.keyTooltip),
        cap: meta.short,
        run: combo(KEYSYM.meta),
      });
    case "modifiers":
      return modifierEntries(context);
    case "functionKeys":
      return one({
        cap: "Fn",
        children: FUNCTION_KEYS.map((fn) => ({
          key: fn.cap,
          label: fn.cap,
          run: combo(fn.key),
        })),
      });
    case "arrows":
      return ARROW_KEYS.map((arrow) => ({
        key: arrow.dir,
        label: t(arrow.titleKey),
        icon: ARROW_ICONS[arrow.dir],
        iconOnly: true,
        run: combo(arrow.key),
      }));
    default: {
      const nav = NAV_KEYS.find((key) => key.id === item.id);
      return nav ? one({ cap: nav.cap, run: combo(...nav.keys) }) : null;
    }
  }
}

interface SessionContext {
  t: Translate;
  displayRef: React.RefObject<GuacamoleDisplayHandle | null>;
  actions: Actions;
  viewOnly: boolean;
  onToggleViewOnly?: () => void;
  fileBrowserOpen: boolean;
  onToggleFileBrowser?: () => void;
  copiedFiles?: CopiedFiles | null;
  copiedCount: number;
  recording: ReturnType<typeof useSessionRecording>;
  onShare?: () => void;
  touchMode?: GuacamoleTouchMode | null;
  onTouchModeChange?: (mode: GuacamoleTouchMode) => void;
}

function recordLabelKey({ forced, recording }: SessionContext["recording"]) {
  if (!recording) return "remoteDesktop.toolbar.recordStart";
  return forced
    ? "remoteDesktop.toolbar.recordRequiredLabel"
    : "remoteDesktop.toolbar.recordStop";
}

/** The items that act on the session itself. Null for any other item. */
export function sessionEntries(
  item: ToolbarItemInfo,
  context: SessionContext,
): Entry[] | null {
  const { t, actions, displayRef, viewOnly, recording } = context;
  const one = (entry: Partial<Entry>) => oneEntry(item, t, entry);
  switch (item.id) {
    case "paste":
      return one({ run: actions.paste });
    case "typeClipboard":
      return one({ run: () => void actions.typeClipboard() });
    case "logoff":
      return one({ run: () => void actions.signOut() });
    case "viewOnly":
      return one({
        title: t(
          viewOnly
            ? "remoteDesktop.toolbar.viewOnlyOn"
            : "remoteDesktop.toolbar.viewOnlyOff",
        ),
        checked: viewOnly,
        run: () => context.onToggleViewOnly?.(),
      });
    case "files":
      return one({
        checked: context.fileBrowserOpen,
        run: () => context.onToggleFileBrowser?.(),
      });
    case "copiedFiles":
      return one({
        label: t(
          desktopBridge()?.copyTempFiles
            ? "remoteDesktop.clipboard.copyFiles"
            : "remoteDesktop.clipboard.downloadFiles",
          { count: context.copiedCount },
        ),
        run: () => {
          if (context.copiedFiles) {
            void actions.bringFiles(context.copiedFiles);
          }
        },
      });
    case "record":
      return one({
        label: t(recordLabelKey(recording)),
        checked: recording.recording,
        run: () => void actions.toggleRecording(),
      });
    case SHARE_ITEM:
      return one({ run: context.onShare });
    case "touchMode": {
      const touch = context.touchMode === "touchscreen";
      return one({
        label: t(
          touch
            ? "remoteDesktop.toolbar.switchToTrackpad"
            : "remoteDesktop.toolbar.switchToTouch",
        ),
        icon: DeviceMobileIcon,
        iconOnly: true,
        checked: touch,
        run: () =>
          context.onTouchModeChange?.(touch ? "touchpad" : "touchscreen"),
      });
    }
    case "softKeyboard":
      return one({
        label: t("remoteDesktop.toolbar.showKeyboard"),
        iconOnly: true,
        onPress: true,
        run: () => displayRef.current?.openSoftKeyboard(),
      });
    default:
      return null;
  }
}

interface PictureContext {
  t: Translate;
  displayRef: React.RefObject<GuacamoleDisplayHandle | null>;
  actions: Actions;
  zoom: number;
  limits: Pick<SessionLimits, "copy" | "download">;
  displays?: RustdeskDisplays | null;
  monitorWindows?: MonitorWindows;
  windowed: ReturnType<typeof useMonitorWindows>;
  canOpenMonitors: boolean;
}

/** A phone shows one window at a time, and watching cannot open more. */
export function canOpenMonitors(
  windowed: ReturnType<typeof useMonitorWindows>,
  viewOnly: boolean,
  phone: boolean,
): boolean {
  if (viewOnly || phone || !windowed.choices) return false;
  return windowed.choices.length > 0 || windowed.canAdd;
}

/** An RDP session's extra windows: the open ones and what can be opened. */
function windowEntries({
  t,
  actions,
  monitorWindows,
  windowed,
}: PictureContext): Entry[] {
  return [
    ...(windowed.choices ?? []).map((choice): Entry => {
      const { key, number, width, height, id } = choice;
      const isOpen = id !== undefined;
      return {
        key,
        label: `${t(
          isOpen
            ? "remoteDesktop.toolbar.monitor"
            : "remoteDesktop.monitors.screen",
          { number },
        )} | ${width}x${height}`,
        checked: isOpen,
        choice: true,
        run: () =>
          isOpen ? monitorWindows?.close(id) : actions.addMonitor(choice),
      };
    }),
    ...(windowed.canAdd
      ? [
          {
            key: "addMonitor",
            label: t("remoteDesktop.monitors.add"),
            icon: PlusIcon,
            run: () => actions.addMonitor(),
          },
        ]
      : []),
  ];
}

/** The monitors the device itself has. */
function deviceMonitorEntries({
  t,
  displays,
  displayRef,
}: PictureContext): Entry[] {
  return (displays?.list ?? []).map((monitor, position) => ({
    key: `monitor-${monitor.index}`,
    label: `${t("remoteDesktop.toolbar.monitor", {
      number: position + 1,
    })} | ${monitor.width}x${monitor.height}`,
    checked: monitor.index === displays?.current,
    choice: true,
    run: () => displayRef.current?.selectDisplay(monitor.index),
  }));
}

function zoomEntries({ t, zoom, displayRef }: PictureContext): Entry[] {
  const percent = `${Math.round(zoom * 100)}%`;
  return [
    {
      key: "zoomOut",
      label: t("remoteDesktop.toolbar.zoomOut"),
      icon: ZoomOutIcon,
      iconOnly: true,
      run: () => displayRef.current?.zoomOut(),
    },
    {
      key: "zoomReset",
      label: t("remoteDesktop.toolbar.resetZoomFrom", { zoom: percent }),
      cap: percent,
      run: () => displayRef.current?.resetZoom(),
    },
    {
      key: "zoomIn",
      label: t("remoteDesktop.toolbar.zoomIn"),
      icon: ZoomInIcon,
      iconOnly: true,
      run: () => displayRef.current?.zoomIn(),
    },
  ];
}

function screenshotEntries({ t, limits, actions }: PictureContext): Entry[] {
  const entries: Entry[] = [];
  if (limits.download) {
    entries.push({
      key: "screenshotSave",
      label: t("remoteDesktop.toolbar.screenshotSave"),
      run: () => void actions.saveScreenshot(),
    });
  }
  if (limits.copy) {
    entries.push({
      key: "screenshotCopy",
      label: t("remoteDesktop.toolbar.screenshotCopy"),
      run: () => void actions.copyScreenshot(),
    });
  }
  return entries;
}

/** The items about the picture: monitors, zoom and screenshots. */
export function pictureEntries(
  item: ToolbarItemInfo,
  context: PictureContext,
): Entry[] | null {
  const one = (entry: Partial<Entry>) => oneEntry(item, context.t, entry);
  switch (item.id) {
    case "monitors":
      return one({
        children: context.canOpenMonitors
          ? windowEntries(context)
          : deviceMonitorEntries(context),
      });
    case "screenshot":
      return one({ children: screenshotEntries(context) });
    case "zoom":
      return zoomEntries(context);
    default:
      return null;
  }
}

/** A button another feature added. */
export function actionEntry(
  item: ToolbarItemInfo,
  t: Translate,
  slotContext: object | undefined,
): Entry[] {
  return oneEntry(item, t, {
    run: () => {
      if (item.source.kind === "action") {
        void invokeAction(item.source.contribution.actionId, slotContext);
      }
    },
  });
}
