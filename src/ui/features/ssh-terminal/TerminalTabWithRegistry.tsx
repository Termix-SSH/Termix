import type { Ref } from "react";
import type { TabProps } from "@/app-api";
import { TerminalTabContent } from "./terminal/TerminalTabContent";
import type { TerminalHandle } from "./terminal/terminal-types";
import { useRegisteredSession } from "./use-registered-session";

/**
 * Registers the tab's terminal handle in the session registry, so
 * terminal.sendToActive/sendToSession (used by the snippets plugin, among
 * others) can reach a live session.
 */
export function TerminalTabWithRegistry(props: TabProps) {
  const host = props.host as
    | {
        id: string;
        name?: string;
        ip?: string;
        username?: string;
        port?: number;
        folder?: string;
      }
    | undefined;
  const trackHandle = useRegisteredSession(
    {
      id: (props.tab as { id: string }).id,
      hostId: host ? Number(host.id) || null : null,
      hostName: host?.name,
      label: props.label,
      ip: host?.ip,
      username: host?.username,
      port: host?.port,
      folder: host?.folder,
      visible: props.isVisible,
    },
    props.isFocusedPane,
    props.handleRef as Ref<TerminalHandle>,
  );
  return <TerminalTabContent {...props} handleRef={trackHandle} />;
}
