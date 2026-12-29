import React, { useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  ArrowUpIcon,
  ChevronDownIcon,
  DeviceMobileIcon,
  KebabHorizontalIcon,
  PlugIcon,
  PlusIcon,
  ScreenFullIcon,
  ScreenNormalIcon,
  SlidersIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from "@/components/icons";
import { Button, ButtonGroup, IconButton } from "@/components/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/tooltip";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import { ActionRow } from "@/components/pane";
import { useConfirm } from "@/components/surface/surface-hooks.ts";
import { useIsMobile } from "@/hooks/use-mobile";
import {
  copyImageToClipboard,
  readFromClipboard,
  readImageFromClipboard,
} from "@/lib/clipboard";
import { desktopBridge } from "@/lib/desktop-bridge";
import { toast } from "sonner";
import type { SessionRecording } from "@/types/session-recording/live";
import {
  MAX_TYPED,
  signOutOfWindows,
  typeAsKeys,
  useSessionRecording,
} from "./session-actions.ts";
import { invokeAction, useTranslation } from "@/app-api";
import type {
  GuacamoleDisplayHandle,
  GuacamoleTouchMode,
} from "./GuacamoleDisplay.tsx";
import type { SessionChoices, SessionLimits } from "./guacamole-api.ts";
import { pictureBlob, savePicture } from "./screenshot.ts";
import {
  detectRuntimeMetaKeyFamily,
  metaKeyLabels,
  type MetaKeyFamily,
} from "./guacamole-meta-key.ts";
import {
  ARROW_KEYS,
  FUNCTION_KEYS,
  KEY_ITEM_IDS,
  KEYSYM,
  NAV_KEYS,
  SHARE_ITEM,
  useToolbarItems,
  type ToolbarItemInfo,
  type ToolbarProtocol,
} from "./toolbar-items.ts";
import type { RustdeskDisplays } from "./rustdesk-video";
import { bringCopiedFiles, fileCount } from "./copied-files.ts";
import { NOTHING } from "./local-paste.ts";
import {
  useMonitorWindows,
  type MonitorChoice,
  type MonitorWindows,
} from "./monitor-windows.ts";
import type { CopiedFiles } from "./session-clipboard.ts";
import {
  DEFAULT_TOOLBAR_SETTINGS,
  countFittingButtons,
  visibleButtons,
  type ToolbarSettings,
} from "./toolbar-settings.ts";
import { useStickyKeys } from "./toolbar-keys.ts";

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

type IconType = React.ComponentType<{ className?: string }>;

/**
 * One thing the bar can do. The same entry draws as a bar button and as a
 * menu item, so the bar and its More menu never disagree.
 */
interface Entry {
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
  const confirm = useConfirm();
  const recording = useSessionRecording(
    slotContext?.origin === "remote" ? null : slotContext?.sessionId,
    recordingState,
  );
  const { latched, sendKey, sendCombo, toggleLatch, releaseLatched } =
    useStickyKeys(displayRef);

  const monitors = displays?.list ?? [];
  const windowed = useMonitorWindows(monitorWindows);
  const phone = useIsMobile();
  // A phone shows one window at a time.
  const canOpenMonitors =
    !viewOnly &&
    !phone &&
    !!windowed.choices &&
    (windowed.choices.length > 0 || windowed.canAdd);
  const copiedCount = copiedFiles ? fileCount(copiedFiles) : 0;

  const fitsSession = (item: ToolbarItemInfo) => {
    // The stream page takes its own input, so no button here can reach it.
    if (protocol === "moonlight") return false;
    if (item.protocols && !item.protocols.includes(protocol)) return false;
    if (item.id === "files") return hasFilesystem && !!onToggleFileBrowser;
    if (item.id === "monitors") return monitors.length > 1 || canOpenMonitors;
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
      canOpenMonitors,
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

  // A Mac calls the Alt key Option.
  const modifierLabel = (labelKey: string) => {
    if (!labelKey) return t(meta.stickyKey);
    return protocol === "ard" && labelKey === "remoteDesktop.toolbar.alt"
      ? t("remoteDesktop.toolbar.option")
      : t(labelKey);
  };

  const signOut = async () => {
    const ok = await confirm({
      title: t("remoteDesktop.toolbar.logoffConfirm"),
      confirmLabel: t("remoteDesktop.toolbar.items.logoff"),
      destructive: true,
    });
    if (!ok) return;
    releaseLatched();
    await signOutOfWindows(sendKey, KEYSYM.meta);
  };

  const toggleRecording = async () => {
    if (recording.forced && recording.recording) {
      toast.info(t("remoteDesktop.toolbar.recordRequired"));
      return;
    }
    const was = recording.recording;
    if (!(await recording.toggle())) {
      toast.error(t("remoteDesktop.toolbar.recordFailed"));
      return;
    }
    if (was) toast.success(t("remoteDesktop.toolbar.recordStopped"));
  };

  const paste = () => {
    const display = displayRef.current;
    if (!display?.isConnected()) return;
    releaseLatched();
    void (async () => {
      try {
        const text = await readFromClipboard();
        const picture = text ? null : await readImageFromClipboard();
        if (!text && !picture) throw new Error();
        if (displayRef.current !== display) return;
        display.paste({ ...NOTHING, text, picture });
      } catch {
        toast.error(t("remoteDesktop.toolbar.pasteUnavailable"));
      }
    })();
  };

  const typeClipboard = async () => {
    const display = displayRef.current;
    if (!display?.isConnected()) return;
    releaseLatched();
    const text = await readFromClipboard().catch(() => "");
    if (!text || text.length > MAX_TYPED) {
      toast.error(
        t(
          text
            ? "remoteDesktop.toolbar.typeTooLong"
            : "remoteDesktop.toolbar.pasteUnavailable",
          { max: MAX_TYPED },
        ),
      );
      return;
    }
    await typeAsKeys(display.sendKey, text, {
      shift: protocol === "vnc" || protocol === "ard",
      going: () => displayRef.current?.isConnected() === true,
    });
  };

  const bringFiles = async (copied: CopiedFiles) => {
    const display = displayRef.current;
    if (!display) return;
    const where = await bringCopiedFiles(copied, display.readCopied(copied));
    if (where === "clipboard") {
      toast.success(t("remoteDesktop.clipboard.filesHere"));
    }
  };

  const addMonitor = (choice?: MonitorChoice) => {
    if (monitorWindows?.add(choice)) return;
    toast.error(t("remoteDesktop.monitors.blocked"));
  };
  const windowEntries = (): Entry[] => [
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
        run: () => (isOpen ? monitorWindows?.close(id) : addMonitor(choice)),
      };
    }),
    ...(windowed.canAdd
      ? [
          {
            key: "addMonitor",
            label: t("remoteDesktop.monitors.add"),
            icon: PlusIcon,
            run: () => addMonitor(),
          },
        ]
      : []),
  ];

  const saveScreenshot = async () => {
    const picture = displayRef.current?.picture();
    if (!picture) return;
    try {
      await savePicture(picture, host);
    } catch {
      toast.error(t("remoteDesktop.toolbar.screenshotFailed"));
    }
  };

  const copyScreenshot = async () => {
    const picture = displayRef.current?.picture();
    if (!picture) return;
    if (await copyImageToClipboard(pictureBlob(picture))) {
      toast.success(t("remoteDesktop.toolbar.screenshotCopied"));
      return;
    }
    toast.error(
      t(
        window.isSecureContext
          ? "remoteDesktop.toolbar.screenshotFailed"
          : "remoteDesktop.toolbar.screenshotNeedsHttps",
      ),
    );
  };

  const combo =
    (...keys: number[]) =>
    () =>
      sendCombo(...keys);

  /** Items that are one button and nothing else. */
  const plainRuns: Partial<Record<string, () => void>> = {
    paste,
    typeClipboard: () => void typeClipboard(),
    logoff: () => void signOut(),
  };

  /** What one bar item does, as entries. */
  const entriesOf = (item: ToolbarItemInfo): Entry[] => {
    const label = t(item.titleKey);
    const one = (entry: Partial<Entry>): Entry[] => [
      { key: item.id, label, icon: item.icon, ...entry },
    ];
    const run = plainRuns[item.id];
    if (run) return one({ run });
    switch (item.id) {
      case "viewOnly":
        return one({
          title: t(
            viewOnly
              ? "remoteDesktop.toolbar.viewOnlyOn"
              : "remoteDesktop.toolbar.viewOnlyOff",
          ),
          checked: viewOnly,
          run: () => onToggleViewOnly?.(),
        });
      case "files":
        return one({
          checked: fileBrowserOpen,
          run: () => onToggleFileBrowser?.(),
        });
      case "copiedFiles":
        return one({
          label: t(
            desktopBridge()?.copyTempFiles
              ? "remoteDesktop.clipboard.copyFiles"
              : "remoteDesktop.clipboard.downloadFiles",
            { count: copiedCount },
          ),
          run: () => {
            if (copiedFiles) void bringFiles(copiedFiles);
          },
        });
      case "monitors":
        if (canOpenMonitors) return one({ children: windowEntries() });
        return one({
          children: monitors.map((monitor, position) => ({
            key: `monitor-${monitor.index}`,
            label: `${t("remoteDesktop.toolbar.monitor", {
              number: position + 1,
            })} | ${monitor.width}x${monitor.height}`,
            checked: monitor.index === displays?.current,
            choice: true,
            run: () => displayRef.current?.selectDisplay(monitor.index),
          })),
        });
      case "screenshot":
        return one({
          children: [
            ...(limits.download
              ? [
                  {
                    key: "screenshotSave",
                    label: t("remoteDesktop.toolbar.screenshotSave"),
                    run: () => void saveScreenshot(),
                  },
                ]
              : []),
            ...(limits.copy
              ? [
                  {
                    key: "screenshotCopy",
                    label: t("remoteDesktop.toolbar.screenshotCopy"),
                    run: () => void copyScreenshot(),
                  },
                ]
              : []),
          ],
        });
      case "record":
        return one({
          label: t(
            recording.forced && recording.recording
              ? "remoteDesktop.toolbar.recordRequiredLabel"
              : recording.recording
                ? "remoteDesktop.toolbar.recordStop"
                : "remoteDesktop.toolbar.recordStart",
          ),
          checked: recording.recording,
          run: () => void toggleRecording(),
        });
      case SHARE_ITEM:
        return one({ run: onShare });
      case "touchMode": {
        const touch = touchMode === "touchscreen";
        return one({
          label: t(
            touch
              ? "remoteDesktop.toolbar.switchToTrackpad"
              : "remoteDesktop.toolbar.switchToTouch",
          ),
          icon: DeviceMobileIcon,
          iconOnly: true,
          checked: touch,
          run: () => onTouchModeChange?.(touch ? "touchpad" : "touchscreen"),
        });
      }
      case "softKeyboard":
        return one({
          label: t("remoteDesktop.toolbar.showKeyboard"),
          iconOnly: true,
          onPress: true,
          run: () => displayRef.current?.openSoftKeyboard(),
        });
      case "zoom":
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
            label: t("remoteDesktop.toolbar.resetZoomFrom", {
              zoom: `${Math.round(zoom * 100)}%`,
            }),
            cap: `${Math.round(zoom * 100)}%`,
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
        return MODIFIERS.map((modifier) => {
          const name = modifierLabel(modifier.labelKey);
          const on = latched.has(modifier.key);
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
            run: () => toggleLatch(modifier.key),
          };
        });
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
      case "keys":
        return one({
          children: catalog
            .filter((other) => KEY_ITEM_IDS.includes(other.id))
            .filter(fitsSession)
            .flatMap(entriesOf),
        });
      default: {
        const nav = NAV_KEYS.find((key) => key.id === item.id);
        if (nav) return one({ cap: nav.cap, run: combo(...nav.keys) });
        return one({
          run: () => {
            if (item.source.kind === "action") {
              void invokeAction(item.source.contribution.actionId, slotContext);
            }
          },
        });
      }
    }
  };

  const menuSide = floating || settings.position === "top" ? "bottom" : "top";

  const menuItem = (entry: Entry): React.ReactNode => {
    if (entry.children && phone) {
      // The menu fills a phone, so a submenu would open off the screen.
      return (
        <React.Fragment key={entry.key}>
          <DropdownMenuLabel>{entry.label}</DropdownMenuLabel>
          {entry.children.map(menuItem)}
        </React.Fragment>
      );
    }
    if (entry.children) {
      return (
        <DropdownMenuSub key={entry.key}>
          <DropdownMenuSubTrigger>
            {entry.icon && <entry.icon />}
            {entry.label}
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            {entry.children.map(menuItem)}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      );
    }
    if (entry.checked !== undefined) {
      return (
        <DropdownMenuCheckboxItem
          key={entry.key}
          checked={entry.checked}
          onSelect={(event) => {
            if (!entry.choice) event.preventDefault();
            entry.run?.();
          }}
        >
          {entry.label}
        </DropdownMenuCheckboxItem>
      );
    }
    return (
      <DropdownMenuItem key={entry.key} onSelect={() => entry.run?.()}>
        {entry.icon && <entry.icon />}
        {entry.label}
      </DropdownMenuItem>
    );
  };

  /** One entry on the bar: a normal button, a menu button or a toggle. */
  const barButton = (entry: Entry, labeled: boolean): React.ReactNode => {
    const Icon = entry.icon;
    const showIcon = !!Icon && (!labeled || entry.iconOnly || !entry.cap);
    const text =
      entry.iconOnly && Icon
        ? null
        : labeled || !Icon
          ? (entry.cap ?? entry.label)
          : null;
    const tip = entry.title ?? entry.label;
    const isWide = !!text || !!entry.children;
    const button = (
      <Button
        key={entry.key}
        type="button"
        size={isWide ? "normal" : "icon"}
        className={isWide ? "px-2" : undefined}
        aria-label={tip}
        aria-pressed={entry.children ? undefined : entry.checked}
        onPointerDown={
          entry.onPress
            ? (event) => {
                event.preventDefault();
                entry.run?.();
              }
            : undefined
        }
        onClick={entry.children ? undefined : () => entry.run?.()}
      >
        {showIcon && Icon && <Icon />}
        {text}
        {entry.children && <ChevronDownIcon />}
      </Button>
    );
    const control = entry.children ? (
      <DropdownMenu key={entry.key}>
        <DropdownMenuTrigger asChild>{button}</DropdownMenuTrigger>
        <DropdownMenuContent side={menuSide} align="start">
          {entry.children.map(menuItem)}
        </DropdownMenuContent>
      </DropdownMenu>
    ) : (
      button
    );
    // A tooltip only when the bar does not already say it all.
    if (text && text === tip) return control;
    return (
      <Tooltip key={entry.key}>
        <TooltipTrigger asChild>
          {entry.children ? (
            <span className="inline-flex">{control}</span>
          ) : (
            control
          )}
        </TooltipTrigger>
        <TooltipContent side={menuSide}>{tip}</TooltipContent>
      </Tooltip>
    );
  };

  // Items with more than one button (zoom, modifiers, arrows) join into one
  // group, so related keys read as one control.
  const renderItem = (item: ToolbarItemInfo, labeled: boolean) => {
    const entries = entriesOf(item);
    return (
      <span key={item.id} data-toolbar-item={item.id} className="flex shrink-0">
        {entries.length > 1 ? (
          <ButtonGroup label={t(item.titleKey)}>
            {entries.map((entry) => barButton(entry, labeled))}
          </ButtonGroup>
        ) : (
          entries.map((entry) => barButton(entry, labeled))
        )}
      </span>
    );
  };

  // How many items stay on the bar (null for all), and whether labels fit.
  const rowRef = useRef<HTMLDivElement>(null);
  const labeledRef = useRef<HTMLDivElement>(null);
  const iconRef = useRef<HTMLDivElement>(null);
  const [layout, setLayout] = useState<{
    labeled: boolean;
    fit: number | null;
  }>(() => ({ labeled: settings.labels === "labeled", fit: null }));

  useLayoutEffect(() => {
    const row = rowRef.current;
    if (!row) return;
    let frame: number | null = null;
    const measure = () => {
      frame = null;
      const available = row.getBoundingClientRect().width;
      if (available <= 0) return;
      const gap = parseFloat(getComputedStyle(row).columnGap) || 0;
      const widths = (measured: HTMLDivElement | null) =>
        Array.from(measured?.children ?? []).map(
          (child) => child.getBoundingClientRect().width,
        );
      const labeled = widths(labeledRef.current);
      const icons = widths(iconRef.current);
      // The last measured child is the More button.
      const overflowWidth = icons.pop() ?? 0;
      labeled.pop();
      const labeledTotal =
        labeled.reduce((sum, width) => sum + width, 0) +
        gap * Math.max(0, labeled.length - 1);
      const fit = countFittingButtons(icons, available, overflowWidth, gap);
      const next =
        settings.labels === "labeled" && labeledTotal <= available
          ? { labeled: true, fit: null }
          : { labeled: false, fit: fit >= icons.length ? null : fit };
      setLayout((current) =>
        current.labeled === next.labeled && current.fit === next.fit
          ? current
          : next,
      );
    };
    const schedule = () => {
      if (frame == null) frame = window.requestAnimationFrame(measure);
    };
    measure();
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(schedule);
    observer?.observe(row);
    return () => {
      if (frame != null) window.cancelAnimationFrame(frame);
      observer?.disconnect();
    };
  }, [items, settings.labels, t, zoom, latched, meta.short, copiedCount]);

  const fit = layout.fit ?? items.length;
  const shown = items.slice(0, fit);
  const overflow = items.slice(fit);
  // The phone keyboard has to stay on the bar: opening it from the More
  // menu moves focus to the menu and the phone hides its keyboard again.
  const keyboardAt = overflow.findIndex((item) => item.id === "softKeyboard");
  if (keyboardAt >= 0) {
    const [keyboard] = overflow.splice(keyboardAt, 1);
    if (shown.length > 0) overflow.unshift(shown.pop()!);
    shown.push(keyboard);
  }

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

  const quality = choices?.quality ?? "auto";
  const showChoices = !!onChoicesChange && protocol !== "telnet";

  const end = (
    <>
      {microphone}
      {showChoices && (
        <DropdownMenu>
          <Tooltip>
            <TooltipTrigger asChild>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  size="icon"
                  aria-label={t("remoteDesktop.toolbar.display")}
                >
                  <SlidersIcon />
                </Button>
              </DropdownMenuTrigger>
            </TooltipTrigger>
            <TooltipContent side={menuSide}>
              {t("remoteDesktop.toolbar.display")}
            </TooltipContent>
          </Tooltip>
          <DropdownMenuContent side={menuSide} align="end">
            <DropdownMenuLabel>
              {t("remoteDesktop.toolbar.quality")}
            </DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={quality}
              onValueChange={(value) =>
                onChoicesChange?.({
                  quality: value as SessionChoices["quality"],
                  sound: choices?.sound !== false,
                })
              }
            >
              <DropdownMenuRadioItem value="auto">
                {t("remoteDesktop.toolbar.qualityAuto")}
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="high">
                {t("remoteDesktop.toolbar.qualityHigh")}
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="low">
                {t("remoteDesktop.toolbar.qualityLow")}
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
            {(protocol === "rdp" || protocol === "rustdesk") && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuCheckboxItem
                  checked={choices?.sound !== false}
                  onCheckedChange={(on) =>
                    onChoicesChange?.({ quality, sound: on === true })
                  }
                >
                  {t("remoteDesktop.toolbar.sound")}
                </DropdownMenuCheckboxItem>
              </>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="font-normal text-fg-dim">
              {t("remoteDesktop.toolbar.choicesReconnect")}
            </DropdownMenuLabel>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {onToggleFullscreen && (
        <IconButton
          variant="normal"
          side={menuSide}
          aria-pressed={fullscreen}
          label={t(
            fullscreen
              ? "remoteDesktop.toolbar.exitFullScreen"
              : "remoteDesktop.toolbar.fullScreen",
          )}
          onClick={onToggleFullscreen}
        >
          {fullscreen ? <ScreenNormalIcon /> : <ScreenFullIcon />}
        </IconButton>
      )}
      {onDisconnect && (
        <IconButton
          variant="normal"
          side={menuSide}
          label={t("remoteDesktop.toolbar.disconnect")}
          onClick={onDisconnect}
        >
          <PlugIcon />
        </IconButton>
      )}
    </>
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
      end={end}
    >
      <div
        ref={rowRef}
        data-toolbar-buttons
        className="relative flex min-w-0 flex-1 items-center gap-2 overflow-hidden"
      >
        {measureRow(true, labeledRef)}
        {measureRow(false, iconRef)}
        {shown.map((item) => renderItem(item, layout.labeled))}
        {overflow.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>{moreButton}</DropdownMenuTrigger>
            <DropdownMenuContent side={menuSide} align="end">
              {overflow.map((item, index) => (
                <React.Fragment key={item.id}>
                  {index > 0 && <DropdownMenuSeparator />}
                  {entriesOf(item).map(menuItem)}
                </React.Fragment>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </ActionRow>
  );
};
