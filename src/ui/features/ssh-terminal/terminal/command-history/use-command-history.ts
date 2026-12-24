import { createContext, useContext } from "react";

interface CommandHistoryContextType {
  commandHistory: string[];
  isLoading: boolean;
  setCommandHistory: (history: string[]) => void;
  setIsLoading: (loading: boolean) => void;
  onSelectCommand?: (command: string) => void;
  setOnSelectCommand: (callback: (command: string) => void) => void;
  onDeleteCommand?: (command: string) => void;
  setOnDeleteCommand: (callback: (command: string) => void) => void;
  openCommandHistory: () => void;
  setOpenCommandHistory: (callback: () => void) => void;
}

export const CommandHistoryContext = createContext<
  CommandHistoryContextType | undefined
>(undefined);

export function useCommandHistory() {
  const context = useContext(CommandHistoryContext);
  if (context === undefined) {
    throw new Error(
      "useCommandHistory must be used within a CommandHistoryProvider",
    );
  }
  return context;
}
