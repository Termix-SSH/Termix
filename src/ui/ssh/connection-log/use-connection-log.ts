import { useContext } from "react";
import { ConnectionLogContext } from "@/ssh/connection-log/ConnectionLogContext";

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
