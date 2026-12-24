import React, {
  useState,
  useCallback,
  type ReactNode,
} from "react";
import { CommandHistoryContext } from "@/features/ssh-terminal/terminal/command-history/use-command-history";

export function CommandHistoryProvider({ children }: { children: ReactNode }) {
  const [commandHistory, setCommandHistory] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [onSelectCommand, setOnSelectCommand] = useState<
    ((command: string) => void) | undefined
  >(undefined);
  const [onDeleteCommand, setOnDeleteCommand] = useState<
    ((command: string) => void) | undefined
  >(undefined);
  const [openCommandHistory, setOpenCommandHistory] = useState<
    (() => void) | undefined
  >(() => () => {});

  const handleSetOnSelectCommand = useCallback(
    (callback: (command: string) => void) => {
      setOnSelectCommand(() => callback);
    },
    [],
  );

  const handleSetOnDeleteCommand = useCallback(
    (callback: (command: string) => void) => {
      setOnDeleteCommand(() => callback);
    },
    [],
  );

  const handleSetOpenCommandHistory = useCallback((callback: () => void) => {
    setOpenCommandHistory(() => callback);
  }, []);

  return (
    <CommandHistoryContext.Provider
      value={{
        commandHistory,
        isLoading,
        setCommandHistory,
        setIsLoading,
        onSelectCommand,
        setOnSelectCommand: handleSetOnSelectCommand,
        onDeleteCommand,
        setOnDeleteCommand: handleSetOnDeleteCommand,
        openCommandHistory: openCommandHistory || (() => {}),
        setOpenCommandHistory: handleSetOpenCommandHistory,
      }}
    >
      {children}
    </CommandHistoryContext.Provider>
  );
}
