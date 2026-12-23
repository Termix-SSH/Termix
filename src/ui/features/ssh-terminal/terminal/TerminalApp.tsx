import React from "react";
import { Terminal } from "./Terminal";
import { tmuxAttachCommand } from "./tmux-attach-command";
import { CommandHistoryProvider } from "./command-history/CommandHistoryContext";
import { StandaloneWindow } from "@/components/standalone-window";

interface TerminalAppProps {
  hostId?: string;
  /** tmux session to attach to once the shell is ready (tmux monitor "Attach"). */
  tmuxSession?: string;
}

const TerminalApp: React.FC<TerminalAppProps> = ({ hostId, tmuxSession }) => {
  return (
    <StandaloneWindow hostId={hostId}>
      {(hostConfig) => (
        <CommandHistoryProvider>
          <Terminal
            hostConfig={hostConfig}
            isVisible={true}
            title={hostConfig.name || `${hostConfig.username}@${hostConfig.ip}`}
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
        </CommandHistoryProvider>
      )}
    </StandaloneWindow>
  );
};

export default TerminalApp;
