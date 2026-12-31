import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import { ColorMark } from "@/components/color-mark";
import {
  ContextMenuCheckboxItem,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
} from "@/components/context-menu";
import {
  DropdownMenuCheckboxItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/components/dropdown-menu";
import { BookmarkIcon, CircleSlashIcon } from "@/components/icons";
import { canEditHost } from "@/hosts/editor/host-permissions";
import { hostsChanged } from "@/lib/change-events";
import { bulkUpdateSSHHosts } from "@/api/ssh-host-management-api";
import { TAG_COLORS, tagColor } from "@/theme/tag-colors";
import type { Host } from "@/types/ui-types";

const PARTS = {
  context: {
    Check: ContextMenuCheckboxItem,
    Sub: ContextMenuSub,
    SubContent: ContextMenuSubContent,
    SubTrigger: ContextMenuSubTrigger,
  },
  dropdown: {
    Check: DropdownMenuCheckboxItem,
    Sub: DropdownMenuSub,
    SubContent: DropdownMenuSubContent,
    SubTrigger: DropdownMenuSubTrigger,
  },
};

/** Marks one of the user's own hosts with a color, or takes it off. */
export function HostColorMenu({
  host,
  menu,
  iconClass,
}: {
  host: Host;
  menu: keyof typeof PARTS;
  /** Spacing the menu gives its other icons. */
  iconClass?: string;
}) {
  const { t } = useTranslation();
  const { Check, Sub, SubTrigger, SubContent } = PARTS[menu];
  if (host.isShared || !canEditHost(host) || !(Number(host.id) > 0))
    return null;
  const own = tagColor(host.color);
  const pick = async (hex: string | null) => {
    try {
      const result = await bulkUpdateSSHHosts([Number(host.id)], {
        color: hex,
      });
      if (!result.updated) throw new Error("not saved");
      hostsChanged.notify();
    } catch {
      toast.error(t("nav.colorFailed"));
    }
  };
  return (
    <Sub>
      <SubTrigger>
        <BookmarkIcon className={iconClass} />
        {t("nav.color")}
      </SubTrigger>
      <SubContent>
        <Check checked={!own} onSelect={() => void pick(null)}>
          <CircleSlashIcon className="size-3" />
          {t("nav.colorNone")}
        </Check>
        {TAG_COLORS.map((color) => (
          <Check
            key={color.id}
            checked={own?.id === color.id}
            onSelect={() => void pick(color.hex)}
          >
            <ColorMark color={color} decorative className="menu-icon" />
            {t(`nav.colors.${color.id}`)}
          </Check>
        ))}
      </SubContent>
    </Sub>
  );
}
