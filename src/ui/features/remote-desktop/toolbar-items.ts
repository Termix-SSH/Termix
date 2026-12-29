import { useMemo, type ComponentType } from "react";
import {
  ArrowUpIcon,
  CommandPaletteIcon,
  DeviceCameraIcon,
  DeviceDesktopIcon,
  DeviceMobileIcon,
  DotFillIcon,
  DownloadIcon,
  EyeIcon,
  FileDirectoryIcon,
  LockIcon,
  PasteIcon,
  SearchIcon,
  ShareAndroidIcon,
  SignOutIcon,
  StopIcon,
  TypographyIcon,
  ZoomInIcon,
} from "@/components/icons";
import { useSlotContributions, type SlotContribution } from "@/app-api";
import type { Protocol } from "./host-remote";

/** The id the button had while a plugin added it, so saved bars keep it. */
export const SHARE_ITEM = "session-sharing.share";
export const REMOTE_DESKTOP_TOOLBAR_SLOT = "remote-desktop.toolbar";
/** Panels other plugins dock beside the display, opened by a toolbar action. */
export const REMOTE_DESKTOP_SIDE_PANEL_SLOT = "remote-desktop.sidePanel";

type Icon = ComponentType<{ className?: string }>;

export type ToolbarProtocol = Protocol;

/** Keys a single press sends: pressed in order, released in reverse. */
interface KeyButton {
  id: string;
  /** Printed on the button, like a key cap. */
  cap: string;
  titleKey: string;
  keys: number[];
}

export const KEYSYM = {
  ctrl: 0xffe3,
  alt: 0xffe9,
  shift: 0xffe1,
  meta: 0xffeb,
  delete: 0xffff,
  l: 0x006c,
  escape: 0xff1b,
  space: 0x0020,
  q: 0x0071,
} as const;

export const NAV_KEYS: KeyButton[] = [
  {
    id: "esc",
    cap: "Esc",
    titleKey: "remoteDesktop.toolbar.esc",
    keys: [0xff1b],
  },
  {
    id: "tab",
    cap: "Tab",
    titleKey: "remoteDesktop.toolbar.tab",
    keys: [0xff09],
  },
  {
    id: "home",
    cap: "Home",
    titleKey: "remoteDesktop.toolbar.home",
    keys: [0xff50],
  },
  {
    id: "end",
    cap: "End",
    titleKey: "remoteDesktop.toolbar.end",
    keys: [0xff57],
  },
  {
    id: "pageUp",
    cap: "PgUp",
    titleKey: "remoteDesktop.toolbar.pageUp",
    keys: [0xff55],
  },
  {
    id: "pageDown",
    cap: "PgDn",
    titleKey: "remoteDesktop.toolbar.pageDown",
    keys: [0xff56],
  },
];

export const ARROW_KEYS = [
  { dir: "up", titleKey: "remoteDesktop.toolbar.arrowUp", key: 0xff52 },
  { dir: "left", titleKey: "remoteDesktop.toolbar.arrowLeft", key: 0xff51 },
  { dir: "down", titleKey: "remoteDesktop.toolbar.arrowDown", key: 0xff54 },
  { dir: "right", titleKey: "remoteDesktop.toolbar.arrowRight", key: 0xff53 },
] as const;

export const FUNCTION_KEYS = Array.from({ length: 12 }, (_, i) => ({
  cap: `F${i + 1}`,
  key: 0xffbe + i,
}));

type ToolbarItemSource =
  { kind: "builtin" } | { kind: "action"; contribution: SlotContribution };

export interface ToolbarItemInfo {
  id: string;
  titleKey: string;
  icon?: Icon;
  /** Shown under the name in the host editor. */
  hintKey?: string;
  /** Which sessions have it. Contributed actions show everywhere. */
  protocols?: ToolbarProtocol[];
  source: ToolbarItemSource;
}

const DESKTOP: ToolbarProtocol[] = ["rdp", "vnc", "ard", "rustdesk"];
/** A Mac has its own system shortcuts instead of Ctrl+Alt+Del and Win+L. */
const NOT_MAC: ToolbarProtocol[] = ["rdp", "vnc", "rustdesk"];

/**
 * Key buttons new hosts keep in the Keys menu instead of on the bar. A host
 * that saved its own layout keeps what it saved.
 */
export const KEY_ITEM_IDS = [
  "typeClipboard",
  "metaKey",
  "modifiers",
  "functionKeys",
  ...NAV_KEYS.map((key) => key.id),
  "arrows",
];

/** The toolbar's own buttons, in their default order. */
const BUILTIN_ITEMS: ToolbarItemInfo[] = [
  {
    id: "viewOnly",
    titleKey: "remoteDesktop.toolbar.items.viewOnly",
    icon: EyeIcon,
    hintKey: "remoteDesktop.toolbar.hints.viewOnly",
    protocols: DESKTOP,
    source: { kind: "builtin" },
  },
  {
    id: "files",
    titleKey: "remoteDesktop.toolbar.items.files",
    icon: FileDirectoryIcon,
    hintKey: "remoteDesktop.toolbar.hints.files",
    protocols: ["rdp"],
    source: { kind: "builtin" },
  },
  {
    id: "copiedFiles",
    titleKey: "remoteDesktop.toolbar.items.copiedFiles",
    icon: DownloadIcon,
    hintKey: "remoteDesktop.toolbar.hints.copiedFiles",
    protocols: ["rdp"],
    source: { kind: "builtin" },
  },
  {
    id: "monitors",
    titleKey: "remoteDesktop.toolbar.items.monitors",
    icon: DeviceDesktopIcon,
    hintKey: "remoteDesktop.toolbar.hints.monitors",
    protocols: ["rdp", "rustdesk"],
    source: { kind: "builtin" },
  },
  {
    id: "paste",
    titleKey: "remoteDesktop.toolbar.items.paste",
    icon: PasteIcon,
    protocols: [...DESKTOP, "telnet"],
    source: { kind: "builtin" },
  },
  {
    id: "screenshot",
    titleKey: "remoteDesktop.toolbar.items.screenshot",
    icon: DeviceCameraIcon,
    hintKey: "remoteDesktop.toolbar.hints.screenshot",
    protocols: ["rdp", "vnc", "ard", "telnet", "rustdesk"],
    source: { kind: "builtin" },
  },
  {
    id: "touchMode",
    titleKey: "remoteDesktop.toolbar.items.touchMode",
    icon: DeviceMobileIcon,
    hintKey: "remoteDesktop.toolbar.hints.touchMode",
    source: { kind: "builtin" },
  },
  {
    id: "softKeyboard",
    titleKey: "remoteDesktop.toolbar.items.softKeyboard",
    icon: TypographyIcon,
    hintKey: "remoteDesktop.toolbar.hints.softKeyboard",
    protocols: DESKTOP,
    source: { kind: "builtin" },
  },
  {
    id: "zoom",
    titleKey: "remoteDesktop.toolbar.items.zoom",
    icon: ZoomInIcon,
    protocols: DESKTOP,
    source: { kind: "builtin" },
  },
  {
    id: "ctrlAltDel",
    titleKey: "remoteDesktop.toolbar.ctrlAltDel",
    icon: CommandPaletteIcon,
    protocols: NOT_MAC,
    source: { kind: "builtin" },
  },
  {
    id: "keys",
    titleKey: "remoteDesktop.toolbar.items.keys",
    hintKey: "remoteDesktop.toolbar.hints.keys",
    source: { kind: "builtin" },
  },
  {
    id: "lock",
    titleKey: "remoteDesktop.toolbar.items.lock",
    icon: LockIcon,
    protocols: NOT_MAC,
    source: { kind: "builtin" },
  },
  {
    id: "logoff",
    titleKey: "remoteDesktop.toolbar.items.logoff",
    icon: SignOutIcon,
    hintKey: "remoteDesktop.toolbar.hints.logoff",
    protocols: ["rdp"],
    source: { kind: "builtin" },
  },
  {
    id: "record",
    titleKey: "remoteDesktop.toolbar.items.record",
    icon: DotFillIcon,
    hintKey: "remoteDesktop.toolbar.hints.record",
    protocols: ["rdp", "vnc", "ard", "telnet", "rustdesk"],
    source: { kind: "builtin" },
  },
  {
    id: SHARE_ITEM,
    titleKey: "remoteDesktop.toolbar.items.share",
    icon: ShareAndroidIcon,
    hintKey: "remoteDesktop.toolbar.hints.share",
    protocols: ["rdp", "vnc", "ard", "telnet", "rustdesk"],
    source: { kind: "builtin" },
  },
  {
    id: "forceQuit",
    titleKey: "remoteDesktop.toolbar.items.forceQuit",
    icon: StopIcon,
    protocols: ["ard"],
    source: { kind: "builtin" },
  },
  {
    id: "macLock",
    titleKey: "remoteDesktop.toolbar.items.macLock",
    icon: LockIcon,
    protocols: ["ard"],
    source: { kind: "builtin" },
  },
  {
    id: "spotlight",
    titleKey: "remoteDesktop.toolbar.items.spotlight",
    icon: SearchIcon,
    protocols: ["ard"],
    source: { kind: "builtin" },
  },
  {
    id: "typeClipboard",
    titleKey: "remoteDesktop.toolbar.items.typeClipboard",
    icon: PasteIcon,
    hintKey: "remoteDesktop.toolbar.hints.typeClipboard",
    protocols: DESKTOP,
    source: { kind: "builtin" },
  },
  {
    id: "metaKey",
    titleKey: "remoteDesktop.toolbar.items.metaKey",
    protocols: DESKTOP,
    source: { kind: "builtin" },
  },
  {
    id: "modifiers",
    titleKey: "remoteDesktop.toolbar.items.modifiers",
    hintKey: "remoteDesktop.toolbar.hints.modifiers",
    protocols: DESKTOP,
    source: { kind: "builtin" },
  },
  {
    id: "functionKeys",
    titleKey: "remoteDesktop.toolbar.fnToggle",
    source: { kind: "builtin" },
  },
  ...NAV_KEYS.map((key): ToolbarItemInfo => ({
    id: key.id,
    titleKey: key.titleKey,
    source: { kind: "builtin" },
  })),
  {
    id: "arrows",
    titleKey: "remoteDesktop.toolbar.items.arrows",
    icon: ArrowUpIcon,
    source: { kind: "builtin" },
  },
];

/**
 * Every button the toolbar can show: its own, then what other plugins add.
 * The host editor lists the same set.
 */
export function useToolbarItems(
  when?: Record<string, unknown>,
): ToolbarItemInfo[] {
  const contributions = useSlotContributions(REMOTE_DESKTOP_TOOLBAR_SLOT, when);
  return useMemo(() => {
    const actions = contributions
      .filter((contribution) => contribution.kind !== "component")
      .map((contribution): ToolbarItemInfo => ({
        id: contribution.actionId,
        titleKey: contribution.titleKey,
        icon: contribution.icon as Icon | undefined,
        source: { kind: "action", contribution },
      }));
    return [...BUILTIN_ITEMS, ...actions];
  }, [contributions]);
}
