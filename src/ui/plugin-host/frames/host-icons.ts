import { createElement, forwardRef, type ReactElement } from "react";
import {
  CirclePlay,
  Code,
  Container,
  Folder,
  Globe,
  History,
  Link,
  MessagesSquare,
  Monitor,
  MonitorSmartphone,
  MousePointer2,
  RadioTower,
  Server,
  Terminal,
  Video,
  type LucideIcon,
  type LucideProps,
} from "lucide-react";
import { decodeIconValue } from "@/plugin-frame/frame-icons";
import { PluginIcon } from "@/plugin-frame/frame-plugin-icon";
import { hasPluginIcon } from "@/plugin-frame/has-plugin-icon";
import { isWireIcon, type WireIcon } from "@/plugin-frame/protocol";
import { iconToWire, lucideName, WRAPPED_ICON } from "@/plugin-frame/wire";

const named = new Map<string, LucideIcon>();
/** The shapes a frame sent with its icon, to hand on to other frames. */
const sentShapes = new WeakMap<object, unknown>();

/** A Lucide icon by name that loads its own file when first drawn. */
function byName(name: string, node: unknown): LucideIcon | undefined {
  if (!hasPluginIcon(name)) return undefined;
  const key = node ? `${name} ${JSON.stringify(node)}` : name;
  let icon = named.get(key);
  if (!icon) {
    icon = forwardRef<SVGSVGElement, LucideProps>(
      function NamedIcon(props, ref) {
        return createElement(PluginIcon, { name, ...props, ref });
      },
    ) as LucideIcon;
    icon.displayName = name;
    if (node) sentShapes.set(icon, node);
    named.set(key, icon);
  }
  return icon;
}

/** A plugin's wire icon in the shell, loading only the icons it draws. */
export function decodeHostIconValue(
  value: unknown,
): LucideIcon | ReactElement | undefined {
  const node = isWireIcon(value) ? value.node : undefined;
  return decodeIconValue(value, (name) => byName(name, node));
}

/** Frames only draw Lucide shapes, so Termix's own icons go as their match. */
const FOR_FRAMES: Record<string, LucideIcon> = {
  BroadcastIcon: RadioTower,
  CodeIcon: Code,
  CommentDiscussionIcon: MessagesSquare,
  ContainerIcon: Container,
  CursorIcon: MousePointer2,
  DeviceCameraVideoIcon: Video,
  DeviceDesktopIcon: Monitor,
  FileDirectoryIcon: Folder,
  GlobeIcon: Globe,
  HistoryIcon: History,
  LinkIcon: Link,
  MirrorIcon: MonitorSmartphone,
  PlayIcon: CirclePlay,
  ServerIcon: Server,
  TerminalIcon: Terminal,
};

/** An icon the shell holds, as another frame can draw it. */
export function shellIconToWire(icon: unknown): WireIcon | undefined {
  // A plugin's icons are kept inside an error boundary.
  const drawn =
    (icon as { [WRAPPED_ICON]?: unknown } | null | undefined)?.[WRAPPED_ICON] ??
    icon;
  const name = lucideName(drawn);
  const node = name ? sentShapes.get(drawn as object) : undefined;
  if (name && node) return { $icon: name, node };
  return iconToWire((name && FOR_FRAMES[name]) || drawn);
}

/**
 * Like shellIconToWire, for a field old plugins render without checking: an
 * icon that cannot be sent becomes the plugin glyph, not nothing.
 */
export function rowIconToWire(icon: unknown): WireIcon {
  return shellIconToWire(icon) ?? { $icon: "Puzzle" };
}
