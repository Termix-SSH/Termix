import type React from "react";
import { createContext, useContext } from "react";
import type { LogEntry } from "@/types/connection-log.ts";

interface ConnectionLogContextType {
  logs: LogEntry[];
  addLog: (entry: Omit<LogEntry, "id" | "timestamp">) => void;
  setLogs: (entries: Omit<LogEntry, "id" | "timestamp">[]) => void;
  clearLogs: () => void;
  isExpanded: boolean;
  toggleExpanded: () => void;
  setIsExpanded: React.Dispatch<React.SetStateAction<boolean>>;
}

export const ConnectionLogContext = createContext<
  ConnectionLogContextType | undefined
>(undefined);

export function useConnectionLog() {
  const context = useContext(ConnectionLogContext);
  if (!context) {
    throw new Error(
      "useConnectionLog must be used within ConnectionLogProvider",
    );
  }
  return context;
}

// Loading and error screens render outside any provider, so they get undefined
// instead of a crash.

export function useOptionalConnectionLog() {
  return useContext(ConnectionLogContext);
}
