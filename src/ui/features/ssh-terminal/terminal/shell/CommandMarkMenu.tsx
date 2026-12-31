import { toast } from "sonner";
import { CopyIcon, TypographyIcon } from "@/components/icons";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/tooltip";
import { copyToClipboard } from "@/lib/clipboard";
import { useTranslation } from "@/app-api";
import type { CommandMarks } from "./command-marks";
import { markLabel } from "./describe-command";
import type { MarkView } from "./mark-view";

/** How a command went, beside its mark, and what to do with its output. */
export function CommandMarkMenu({
  view,
  marks,
  onClose,
}: {
  view: MarkView;
  marks: CommandMarks;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { mark, at, menu } = view;
  const anchor = (
    <span
      aria-hidden="true"
      className="pointer-events-none fixed size-0"
      style={{ left: at.x, top: at.y }}
    />
  );
  if (!menu) {
    return (
      <Tooltip open>
        <TooltipTrigger asChild>{anchor}</TooltipTrigger>
        <TooltipContent side="right">{markLabel(t, mark)}</TooltipContent>
      </Tooltip>
    );
  }
  const text = marks.text(mark);
  return (
    <DropdownMenu open onOpenChange={(open) => !open && onClose()}>
      <DropdownMenuTrigger asChild>{anchor}</DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="right" sideOffset={4}>
        <DropdownMenuLabel>{markLabel(t, mark)}</DropdownMenuLabel>
        <DropdownMenuItem
          disabled={!text}
          onSelect={() => {
            void copyToClipboard(text).then((copied) => {
              if (copied) toast.success(t("terminalTools.output.copied"));
              else toast.error(t("terminalTools.output.copyFailed"));
            });
          }}
        >
          <CopyIcon className="size-icon" />
          {t("terminalTools.commands.copyOutput")}
        </DropdownMenuItem>
        <DropdownMenuItem disabled={!text} onSelect={() => marks.select(mark)}>
          <TypographyIcon className="size-icon" />
          {t("terminalTools.commands.selectOutput")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
