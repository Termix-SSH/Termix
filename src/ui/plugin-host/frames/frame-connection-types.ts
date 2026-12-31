import type { FrameRole } from "@/plugin-frame/protocol";
import type { FramePort } from "@/plugin-frame/rpc";

export interface FrameEvents {
  /** A view's current props, sent with its boot data. */
  getProps?: () => Record<string, unknown>;
  onEvent?: (name: string, data: unknown) => void;
  /** An event still in wire form; true when it was handled. */
  onRaw?: (name: string, data: unknown) => boolean;
  onReady?: () => void;
  onFailed?: (message: string) => void;
  /** The frame called the shell. */
  onCall?: () => void;
}

export interface FrameConnection {
  pluginId: string;
  role: FrameRole;
  key?: string;
  /** This frame's own name for what it holds: watches, ports, parts. */
  owner: string;
  iframe: HTMLIFrameElement;
  port: FramePort | null;
  events: FrameEvents;
  /** Last time the user pressed a key or clicked in the frame, or triggered one of its actions from the shell. */
  lastInteraction: number;
  close: () => void;
}
