import { DropdownMenuItem } from "@/components/dropdown-menu";
import { pluginIcon } from "@/shell/plugin-icon-component";
import type { HostRowEntry } from "./host-row-entry";

type EntryItems = NonNullable<HostRowEntry["items"]>;

/** The choices of one host tool, in the row's menu and in its tray button. */
export function RowEntryItems({
  icon,
  items,
}: {
  icon: HostRowEntry["icon"];
  items: EntryItems;
}) {
  const Icon = pluginIcon(icon);
  return items.map((item) => (
    <DropdownMenuItem
      key={item.id}
      onClick={(e) => {
        e.stopPropagation();
        item.run();
      }}
    >
      <Icon className="size-icon me-2" />
      {item.label}
    </DropdownMenuItem>
  ));
}
