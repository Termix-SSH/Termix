import type { SessionRecording } from "../session-recording/live.js";

/** What a part that draws someone else's session gets. */
export interface SharedViewerProps {
  /** Good for one connection to this session, a minute at most. */
  token: string;
  /** The server lets this person type and click. */
  control: boolean;
  origin: "local" | "remote";
  isVisible: boolean;
  onReady: () => void;
  /** The connection is over, with the reason when there is one. */
  onClosed: (reason?: string) => void;
  onRecording: (recording: SessionRecording) => void;
}
