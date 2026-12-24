import { createContext, useContext } from "react";
import { useTranslation } from "@/app-api";
import { RowEndButton } from "@/components/frame-kit";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import {
  ArrowDownIcon,
  ArrowSwitchIcon,
  ArrowUpIcon,
  FileDirectoryIcon,
} from "@/components/icons";

/** Moves a row of the host tree. Keys are "host:12" or "folder:Lab / Web". */
export interface RowMoves {
  canStep: (key: string, by: 1 | -1) => boolean;
  step: (key: string, by: 1 | -1) => void;
  /** Folders the row may go in; "" is outside any folder. */
  folders: (key: string) => string[];
  moveTo: (key: string, folder: string) => void;
}

export const RowMovesContext = createContext<RowMoves | null>(null);

/** While rearranging is on: the same as dragging the row, from a menu. */
export function RowMoveMenu({
  rowKey,
  name,
  tabIndex,
}: {
  rowKey: string;
  name: string;
  tabIndex?: number;
}) {
  const { t } = useTranslation();
  const moves = useContext(RowMovesContext);
  if (!moves) return null;
  return (
    // The menu is inside the row, which opens on a click.
    <span className="contents" onClick={(event) => event.stopPropagation()}>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <RowEndButton
            always
            tabIndex={tabIndex}
            label={t("hosts.moveRow", { name })}
          >
            <ArrowSwitchIcon className="rotate-90" />
          </RowEndButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <MoveItems rowKey={rowKey} moves={moves} />
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  );
}

function MoveItems({ rowKey, moves }: { rowKey: string; moves: RowMoves }) {
  const { t } = useTranslation();
  const folders = moves.folders(rowKey);
  return (
    <>
      <DropdownMenuItem
        disabled={!moves.canStep(rowKey, -1)}
        onSelect={() => moves.step(rowKey, -1)}
      >
        <ArrowUpIcon />
        {t("common.moveUp")}
      </DropdownMenuItem>
      <DropdownMenuItem
        disabled={!moves.canStep(rowKey, 1)}
        onSelect={() => moves.step(rowKey, 1)}
      >
        <ArrowDownIcon />
        {t("common.moveDown")}
      </DropdownMenuItem>
      {folders.length > 0 && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <FileDirectoryIcon />
              {t("hosts.moveToFolder")}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              {folders.map((folder) => (
                <DropdownMenuItem
                  key={folder}
                  onSelect={() => moves.moveTo(rowKey, folder)}
                >
                  {folder || t("hosts.noFolderOption")}
                </DropdownMenuItem>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        </>
      )}
    </>
  );
}
