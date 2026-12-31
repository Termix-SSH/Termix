import type { ToolEntry } from "@/features/ssh-terminal/terminal/terminal-types";
import {
  CopyIcon,
  PasteIcon,
  PencilIcon,
  SearchIcon,
  ToolsIcon,
  TrashIcon,
  TypographyIcon,
} from "@/components/icons";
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
import { useTranslation } from "@/app-api";
import { ToolsMenuItems } from "./ToolsMenu";

export interface TerminalMenuActions {
  hasSelection: boolean;
  onCopy: () => void;
  onPaste: () => void;
  onSelectAll: () => void;
  /** Left out where the terminal has no find bar. */
  onFind?: () => void;
  onClear?: () => void;
  /** Left out where the terminal has no command box. */
  onCommandBox?: () => void;
  tools?: readonly ToolEntry[];
  /** Where there is no tools menu to hold it. */
  record?: Pick<ToolEntry, "icon" | "label" | "run">;
}

/** The terminal's own right click menu, opened where the pointer is. */
export function TerminalContextMenu({
  at,
  onClose,
  actions,
}: {
  at: { x: number; y: number } | null;
  onClose: () => void;
  actions: TerminalMenuActions;
}) {
  const { t } = useTranslation();
  if (!at) return null;
  const RecordIcon = actions.record?.icon;
  return (
    <DropdownMenu open onOpenChange={(open) => !open && onClose()}>
      <DropdownMenuTrigger asChild>
        <span
          aria-hidden="true"
          className="pointer-events-none fixed size-0"
          style={{ left: at.x, top: at.y }}
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" sideOffset={0}>
        <DropdownMenuItem
          disabled={!actions.hasSelection}
          onSelect={actions.onCopy}
        >
          <CopyIcon className="size-icon" />
          {t("terminalTools.menu.copy")}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={actions.onPaste}>
          <PasteIcon className="size-icon" />
          {t("terminalTools.menu.paste")}
        </DropdownMenuItem>
        {actions.onCommandBox && (
          <DropdownMenuItem onSelect={actions.onCommandBox}>
            <PencilIcon className="size-icon" />
            {t("terminalTools.commandBox.title")}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onSelect={actions.onSelectAll}>
          <TypographyIcon className="size-icon" />
          {t("terminalTools.menu.selectAll")}
        </DropdownMenuItem>
        {actions.onFind && (
          <DropdownMenuItem onSelect={actions.onFind}>
            <SearchIcon className="size-icon" />
            {t("terminalTools.menu.find")}
          </DropdownMenuItem>
        )}
        {actions.onClear && (
          <DropdownMenuItem onSelect={actions.onClear}>
            <TrashIcon className="size-icon" />
            {t("terminalTools.menu.clear")}
          </DropdownMenuItem>
        )}
        {actions.record && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={actions.record.run}>
              {RecordIcon && <RecordIcon className="size-icon" />}
              {actions.record.label}
            </DropdownMenuItem>
          </>
        )}
        {actions.tools && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <ToolsIcon className="size-icon" />
                {t("terminalToolbar.tools")}
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                <ToolsMenuItems
                  entries={actions.tools}
                  sendKeyLabel={t("terminalTools.keys.title")}
                />
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
