import { CommandBox } from "../../terminal-tools/command-box/CommandBox";
import { sendCommand } from "../../terminal-tools/command-box/send-command";
import type { TerminalSession } from "../session/terminal-session";
import { useSessionState } from "./use-session-state";

/** The command box under one terminal, while it is open. */
export function SessionCommandBox({
  session,
  inBroadcast,
}: {
  session: TerminalSession;
  inBroadcast: boolean;
}) {
  const openCount = useSessionState(session, (s) => ({
    count: s.commandBox,
  })).count;
  if (!openCount) return null;
  return (
    <CommandBox
      openCount={openCount}
      group={inBroadcast}
      send={async (text, run) => {
        const result = await sendCommand(
          session.props.sessionTabId,
          session.handle,
          text,
          run,
        );
        // As typing does.
        if (result.sent > 0) session.term?.scrollToBottom();
        return result;
      }}
      onClose={() => {
        session.set({ commandBox: 0 });
        setTimeout(() => session.term?.focus(), 0);
      }}
    />
  );
}
