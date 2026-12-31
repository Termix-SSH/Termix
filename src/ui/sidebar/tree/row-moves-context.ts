import { createContext } from "react";

/** Moves a row of the host tree. Keys are "host:12" or "folder:Lab / Web". */
export interface RowMoves {
  canStep: (key: string, by: 1 | -1) => boolean;
  step: (key: string, by: 1 | -1) => void;
  /** Folders the row may go in; "" is outside any folder. */
  folders: (key: string) => string[];
  moveTo: (key: string, folder: string) => void;
}

export const RowMovesContext = createContext<RowMoves | null>(null);
