import { useMemo } from "react";
import type { SharedViewerProps } from "@/types/session-sharing/viewer";
import { GuacamoleDisplay } from "./GuacamoleDisplay";
import type { Protocol } from "./host-remote";

/** Someone else's remote desktop. The server drops what it may not send. */
export function SharedScreen({
  token,
  protocol,
  control,
  origin,
  isVisible,
  onReady,
  onClosed,
  onRecording,
}: SharedViewerProps & { protocol: Protocol }) {
  const config = useMemo(
    () => ({ token, protocol, type: protocol, connectionOrigin: origin }),
    [token, protocol, origin],
  );
  return (
    <GuacamoleDisplay
      connectionConfig={config}
      viewer={control ? "control" : "watch"}
      isVisible={isVisible}
      onConnect={onReady}
      onError={onClosed}
      onLost={onClosed}
      onRecording={onRecording}
    />
  );
}
