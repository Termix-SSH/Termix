import type { SessionBase } from "./session-base";
import { inputParts } from "./input-parts";

/** Keys and pastes from xterm. */
export function onTyped(
  s: SessionBase,
  ws: WebSocket,
  data: string,
  /** What a key encoded for the kitty protocol types in plain terms. */
  typed = data,
): void {
  if (s.sessionEnded) {
    if (typed === "\r") s.reconnectAfterEnd();
    return;
  }
  if (ws.readyState !== WebSocket.OPEN) return;
  s.uploadedPath.userTyped(typed);
  const term = s.term;
  if ((typed === "\r" || typed === "\n") && s.props.onOpenFileInEditor) {
    const match = s.tracker.command.trim().match(/^termix\s+(.+)$/);
    if (match) {
      s.tracker.track(typed);
      s.autocomplete.clearSuggestion();
      term?.write("\r\n");
      s.send({ type: "open_file_in_editor", path: match[1].trim() });
      return;
    }
  }
  s.tracker.track(typed);
  const predicted = s.output.alternateScreen
    ? ""
    : s.output.localEcho?.handleInput(typed);
  if (predicted) term?.write(predicted);
  s.autocomplete.onTyped(typed);
  s.shell?.noteInput(typed);
  for (const part of inputParts(data)) {
    ws.send(JSON.stringify({ type: "input", data: part }));
  }
  s.mirrorInput(typed);
}
