import { Fragment } from "react";
import { useTranslation } from "@/app-api";
import { PointMenu } from "@/components/point-menu";
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
} from "@/components/dropdown-menu";
import {
  folderMenu,
  selectionMenu,
  type FileMenuActions,
  type MenuEntry,
} from "./context-menu-entries";
import type { FileItem } from "./host-types";

interface ContextMenuProps extends FileMenuActions {
  x: number;
  y: number;
  files: FileItem[];
  isVisible: boolean;
  onClose: () => void;
}

function Entry({ entry }: { entry: MenuEntry }) {
  return (
    <DropdownMenuItem
      disabled={entry.disabled}
      variant={entry.danger ? "danger" : "default"}
      onSelect={entry.action}
    >
      {entry.icon}
      {entry.label}
      {entry.shortcut && (
        <DropdownMenuShortcut>{entry.shortcut}</DropdownMenuShortcut>
      )}
    </DropdownMenuItem>
  );
}

export function FileManagerContextMenu({
  x,
  y,
  files,
  isVisible,
  onClose,
  ...actions
}: ContextMenuProps) {
  const { t } = useTranslation();
  if (!isVisible) return null;

  const groups = (
    files.length > 0
      ? selectionMenu(t, actions, files)
      : folderMenu({ t, actions })
  ).filter((group) => group.length > 0);

  return (
    <PointMenu x={x} y={y} onClose={onClose}>
      {groups.map((group, index) => (
        <Fragment key={group[0].label}>
          {index > 0 && <DropdownMenuSeparator />}
          {group.map((entry) => (
            <Entry key={entry.label} entry={entry} />
          ))}
        </Fragment>
      ))}
    </PointMenu>
  );
}
