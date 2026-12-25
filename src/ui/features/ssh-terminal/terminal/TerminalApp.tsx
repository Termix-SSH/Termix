import React from "react";
import { Terminal } from "./Terminal";
import { tmuxAttachCommand } from "./tmux-attach-command";
import { CommandHistoryProvider } from "./command-history/CommandHistoryContext";
import { StandaloneWindow } from "@/components/standalone-window";
import { PopoutTerminal } from "./PopoutTerminal";

interface TerminalAppProps {
  hostId?: string;
  /** tmux session to attach to once the shell is ready (tmux monitor "Attach"). */
  tmuxSession?: string;
  /** Set for a tab moved into this window: the session it takes over. */
  moved?: { sessionId: string; instanceId: string };
}

const TerminalApp: React.FC<TerminalAppProps> = ({
  hostId,
  tmuxSession,
  moved,
}) => {
  return (
    <StandaloneWindow hostId={hostId}>
      {(hostConfig) => (
        <CommandHistoryProvider>
          {moved ? (
            <PopoutTerminal host={hostConfig} {...moved} />
          ) : (
            <Terminal
              hostConfig={hostConfig}
              isVisible={true}
              title={
                hostConfig.name || `${hostConfig.username}@${hostConfig.ip}`
              }
              showTitle={false}
              splitScreen={false}
              onClose={() => {}}
              executeCommand={
                tmuxSession ? tmuxAttachCommand(tmuxSession) : undefined
              }
              // Direct attach, so Auto tmux does not show the session picker
              // instead; executeCommand is the fallback (see TerminalTabContent).
              tmuxAttachSession={tmuxSession || undefined}
              tmuxSession={tmuxSession || undefined}
            />
          )}
        </CommandHistoryProvider>
      )}
    </StandaloneWindow>
  );
};

export default TerminalApp;
