import type { Host } from "@/types/ui-types";
import {
  NetworkSection,
  SshSessionFields,
  StatusCheckFields,
} from "./sections/NetworkSection";
import type { HostFormState } from "./use-host-form";

/** Core rows of a settings group, the ones no registered section owns. */
export function coreFields(
  id: string,
  state: HostFormState,
  host: Host | null,
  hosts: Host[],
): React.ReactNode {
  const ssh = state.defaultsMode || state.protocols.enableSsh;
  switch (id) {
    case "terminal":
      return ssh ? <SshSessionFields state={state} /> : null;
    case "stats":
      return <StatusCheckFields state={state} />;
    case "network":
      return <NetworkSection state={state} host={host} hosts={hosts} />;
    default:
      return null;
  }
}
