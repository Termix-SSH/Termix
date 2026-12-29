import "@xterm/xterm/css/xterm.css";
import { forwardRef, useImperativeHandle } from "react";
import { ConnectionLogProvider } from "@/components/connection/ConnectionLogContext";
import type { TerminalHandle } from "./terminal-types";
import type { SessionProps } from "./session/session-types";
import { SessionView } from "./view/SessionView";
import { useTerminalSession } from "./view/use-terminal-session";

export type { TerminalHandle, TerminalHostConfig } from "./terminal-types";

type Defaulted = "splitScreen" | "disableAutoFocus" | "isQuickConnect";
type Props = Omit<SessionProps, Defaulted> &
  Partial<Pick<SessionProps, Defaulted>> & {
    title?: string;
    showTitle?: boolean;
    isFocusedPane?: boolean;
    onSaveQuickConnect?: () => Promise<void>;
    onEditHost?: () => void;
  };

const Inner = forwardRef<TerminalHandle, Props>(function Inner(props, ref) {
  const values = useTerminalSession({
    ...props,
    splitScreen: props.splitScreen ?? false,
    isQuickConnect: props.isQuickConnect ?? false,
    disableAutoFocus: props.disableAutoFocus ?? false,
  });
  useImperativeHandle(ref, () => values.session.handle, [values.session]);
  return <SessionView {...values} props={props} />;
});

export const Terminal = forwardRef<TerminalHandle, Props>(
  function Terminal(props, ref) {
    return (
      <ConnectionLogProvider>
        <Inner {...props} ref={ref} />
      </ConnectionLogProvider>
    );
  },
);
