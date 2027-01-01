import React, { useState, useCallback } from "react";
import type { LogEntry } from "@/types/connection-log.ts";
import { ConnectionLogContext } from "@/components/connection/use-connection-log";

/** Retries report the same line again, which says nothing new. */
function addLine(logs: LogEntry[], line: LogEntry): LogEntry[] {
  const last = logs.at(-1);
  const same =
    last?.type === line.type &&
    last.stage === line.stage &&
    last.message === line.message;
  return same ? logs : [...logs, line];
}

export function ConnectionLogProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [logs, setLogsState] = useState<LogEntry[]>([]);
  const [isExpanded, setIsExpanded] = useState(false);

  const addLog = useCallback((entry: Omit<LogEntry, "id" | "timestamp">) => {
    const newLog: LogEntry = {
      ...entry,
      id: `${Date.now()}-${Math.random()}`,
      timestamp: new Date(),
    };
    setLogsState((prev) => addLine(prev, newLog));

    if (entry.type === "error" || entry.type === "warning") {
      setIsExpanded(true);
    }
  }, []);

  const setLogs = useCallback(
    (entries: Omit<LogEntry, "id" | "timestamp">[]) => {
      const newLogs = entries.map((entry, index) => ({
        ...entry,
        id: `${Date.now()}-${index}-${Math.random()}`,
        timestamp: new Date(),
      }));
      setLogsState(newLogs.reduce(addLine, []));

      if (entries.some((e) => e.type === "error" || e.type === "warning")) {
        setIsExpanded(true);
      }
    },
    [],
  );

  const clearLogs = useCallback(() => {
    setLogsState([]);
    setIsExpanded(false);
  }, []);

  const toggleExpanded = useCallback(() => {
    setIsExpanded((prev) => !prev);
  }, []);

  return (
    <ConnectionLogContext.Provider
      value={{
        logs,
        addLog,
        setLogs,
        clearLogs,
        isExpanded,
        toggleExpanded,
        setIsExpanded,
      }}
    >
      {children}
    </ConnectionLogContext.Provider>
  );
}
