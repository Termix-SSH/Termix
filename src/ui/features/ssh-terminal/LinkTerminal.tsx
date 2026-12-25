import { useMemo, type Ref } from "react";
import type { TerminalLink } from "@/types/ssh-terminal/terminal-link";
import type { TerminalHandle } from "./terminal/terminal-types";
import { TerminalView } from "./TerminalView";
import { useRegisteredSession } from "./use-registered-session";

interface LinkTerminalProps {
  link: TerminalLink;
  /** What the line leads to, like the port's name. */
  name: string;
  tabId: string;
  label: string;
  isVisible: boolean;
  isFocusedPane: boolean;
  inSplit?: boolean;
  onClose?: () => void;
  handleRef?: Ref<TerminalHandle>;
}

/**
 * The terminal over a plain line, registered as "terminal.link". A feature
 * that has its own way to a device gets the same terminal as an SSH tab.
 */
export function LinkTerminal({
  link,
  name,
  tabId,
  label,
  isVisible,
  isFocusedPane,
  inSplit = false,
  onClose,
  handleRef,
}: LinkTerminalProps) {
  const trackHandle = useRegisteredSession(
    { id: tabId, hostId: null, hostName: name, label, visible: isVisible },
    isFocusedPane,
    handleRef,
  );
  const hostConfig = useMemo(
    () => ({
      name,
      instanceId: tabId,
      ip: "",
      port: 0,
      username: "",
      enableCommandHistory: false,
    }),
    [name, tabId],
  );
  return (
    <TerminalView
      handleRef={trackHandle}
      link={link}
      hostConfig={hostConfig}
      sessionTabId={tabId}
      isVisible={isVisible}
      isFocusedPane={isFocusedPane}
      splitScreen={inSplit}
      onClose={onClose}
    />
  );
}
