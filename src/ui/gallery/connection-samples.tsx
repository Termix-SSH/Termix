import * as React from "react";
import { Button } from "@/components/button";
import { ShieldIcon } from "@/components/icons";
import { ConnectionScreen } from "@/components/connection/ConnectionScreen";
import { ConnectionLogProvider } from "@/components/connection/ConnectionLogContext";
import { useConnectionLog } from "@/components/connection/use-connection-log";
import type { LogEntry } from "@/types/connection-log";
import { Section } from "./component-sections";

type Line = Omit<LogEntry, "id" | "timestamp">;

const CONNECTING: Line[] = [
  { type: "info", stage: "dns", message: "Resolving web-1.lan" },
  {
    type: "info",
    stage: "tcp",
    message: "Opening a connection to 10.0.0.5:22",
  },
  { type: "info", stage: "handshake", message: "SSH handshake done" },
  { type: "info", stage: "auth", message: "Trying password sign in" },
];

const FAILED: Line[] = [
  { type: "info", stage: "dns", message: "Resolving web-1.lan" },
  {
    type: "info",
    stage: "tcp",
    message: "Opening a connection to 10.0.0.5:2222",
  },
  {
    type: "error",
    stage: "tcp",
    message: "connect ECONNREFUSED 10.0.0.5:2222",
  },
];

function Seed({ lines }: { lines: Line[] }) {
  const { addLog, clearLogs } = useConnectionLog();
  React.useEffect(() => {
    clearLogs();
    for (const line of lines) addLog(line);
  }, [addLog, clearLogs, lines]);
  return null;
}

function Sample({
  label,
  lines = [],
  live = false,
  children,
}: {
  label: string;
  lines?: Line[];
  /** Draws a terminal behind it, for the over a live view state. */
  live?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <span className="text-small text-fg-dim">{label}</span>
      <div className="relative h-dialog overflow-hidden rounded-card line-box bg-content">
        {live && (
          <pre className="overflow-hidden p-3 font-mono text-small text-fg-dim">
            {"root@web-1:~# tail -f /var/log/syslog\n"}
            {"Dec 19 21:04:11 web-1 systemd[1]: Started Daily apt upgrade.\n"}
            {"Dec 19 21:04:12 web-1 kernel: eth0: link down\n"}
          </pre>
        )}
        <ConnectionLogProvider>
          <Seed lines={lines} />
          {children}
        </ConnectionLogProvider>
      </div>
    </div>
  );
}

const noop = () => {};

/** Every state of the one connection screen. */
export function ConnectionSection() {
  return (
    <Section id="connection" title="Connection screen">
      <div className="grid gap-4 lg:grid-cols-2">
        <Sample label="Connecting" lines={CONNECTING}>
          <ConnectionScreen
            status="connecting"
            host="web-1"
            detail="root@10.0.0.5:22"
            onClose={noop}
          />
        </Sample>
        <Sample label="Failed" lines={FAILED}>
          <ConnectionScreen
            status="error"
            host="web-1"
            detail="root@10.0.0.5:2222"
            onManualRetry={noop}
            onEditHost={noop}
            onClose={noop}
          />
        </Sample>
        <Sample label="Retrying on its own" lines={FAILED}>
          <ConnectionScreen
            status="error"
            host="web-1"
            detail="root@10.0.0.5:2222"
            attempt={2}
            maxAttempts={5}
            nextRetryInMs={4000}
            onManualRetry={noop}
            onEditHost={noop}
            onClose={noop}
          />
        </Sample>
        <Sample label="Dropped, over a live view" lines={FAILED} live>
          <ConnectionScreen
            overlay
            status="disconnected"
            host="web-1"
            detail="root@10.0.0.5:22"
            errorDetail="Connection reset by peer"
            disconnectedMessage="Connection lost"
            onManualRetry={noop}
            onEditHost={noop}
            onClose={noop}
          />
        </Sample>
        <Sample label="Needs access" lines={FAILED}>
          <ConnectionScreen
            status="error"
            host="db-2"
            detail="admin@10.0.0.9:22"
            errorDetail="This host needs an approved access request"
            onManualRetry={noop}
            onClose={noop}
            extraActions={
              <Button>
                <ShieldIcon />
                Request access
              </Button>
            }
          />
        </Sample>
        <Sample label="Cannot run here">
          <ConnectionScreen
            status="error"
            message="root@10.0.0.5:22"
            unavailable={{
              title: "Docker is not installed",
              hint: "Install Docker on this host, then check again.",
              action: <Button>Docker settings</Button>,
            }}
            onManualRetry={noop}
            onClose={noop}
          />
        </Sample>
      </div>
    </Section>
  );
}
