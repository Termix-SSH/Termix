import { useContext } from "react";
import { CommandHistoryContext } from "@/features/ssh-terminal/terminal/command-history/CommandHistoryContext";

export function useCommandHistory() {
  const context = useContext(CommandHistoryContext);
  if (context === undefined) {
    throw new Error(
      "useCommandHistory must be used within a CommandHistoryProvider",
    );
  }
  return context;
}
