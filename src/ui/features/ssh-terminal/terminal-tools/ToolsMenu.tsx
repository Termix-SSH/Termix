import type { ToolEntry } from "@/features/ssh-terminal/terminal/terminal-types";
import { Fragment } from "react";
import { TypographyIcon } from "@/components/icons";
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/components/dropdown-menu";

import { useTranslation } from "@/app-api";
import { buildToolEntries } from "./tool-entries";

function Item({ entry }: { entry: ToolEntry }) {
  return (
    <DropdownMenuItem onSelect={entry.run}>
      {entry.icon && <entry.icon className="size-icon" />}
      {entry.label}
    </DropdownMenuItem>
  );
}

/** The tools as menu rows, with the keys tucked into their own submenu. */
export function ToolsMenuItems({
  entries,
  sendKeyLabel,
}: {
  entries: readonly ToolEntry[];
  sendKeyLabel: string;
}) {
  const groups = (["session", "find", "output", "fix"] as const)
    .map((group) => entries.filter((entry) => entry.group === group))
    .filter((group) => group.length > 0);
  const keys = entries.filter((entry) => entry.group === "keys");
  return (
    <>
      {groups.map((group, index) => (
        <Fragment key={group[0].key}>
          {index > 0 && <DropdownMenuSeparator />}
          {group.map((entry) => (
            <Item key={entry.key} entry={entry} />
          ))}
        </Fragment>
      ))}
      {keys.length > 0 && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <TypographyIcon className="size-icon" />
              {sendKeyLabel}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              {keys.map((entry) => (
                <Item key={entry.key} entry={entry} />
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        </>
      )}
    </>
  );
}

/**
 * One terminal's tools. Built when its menu opens, so they show what the
 * session can do by then.
 */
export function SessionTools({
  onPick = (run) => run(),
  ...session
}: Parameters<typeof buildToolEntries>[1] & {
  /** Runs the picked tool, once the menu is out of the way. */
  onPick?(run: () => void): void;
}) {
  const { t } = useTranslation();
  return (
    <ToolsMenuItems
      entries={buildToolEntries(t, session).map((entry) => ({
        ...entry,
        run: () => onPick(entry.run),
      }))}
      sendKeyLabel={t("terminalTools.keys.title")}
    />
  );
}
