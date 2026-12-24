import { KebabHorizontalIcon } from "@/components/icons";
import { IconButton } from "@/components/button";
import { useTranslation } from "@/app-api";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/dropdown-menu";
import { NavRow } from "@/components/frame-kit";
import { cn } from "@/lib/utils";
import { type FindItem, type FindSection } from "./find";

/** The results of "Find anything", one heading per section. */
export function FindList({
  sections,
  activeIndex,
  onRun,
  onHover,
  className,
}: {
  sections: FindSection[];
  activeIndex: number;
  onRun: (item: FindItem) => void;
  onHover?: (index: number) => void;
  className?: string;
}) {
  const { t } = useTranslation();
  let at = -1;
  return (
    <div
      role="listbox"
      aria-label={t("frame.find.title")}
      className={cn("flex flex-col", className)}
    >
      {sections.map((section) => (
        <div key={section.id} role="group" aria-label={section.label}>
          <div className="px-3 pt-2 pb-1 text-small text-fg-dim">
            {section.label}
          </div>
          {section.items.map((item) => {
            at += 1;
            const index = at;
            const Icon = item.icon;
            return (
              <NavRow
                key={item.id}
                role="option"
                aria-selected={index === activeIndex}
                aria-disabled={item.disabled || undefined}
                selected={index === activeIndex}
                data-find-item={item.id}
                onMouseEnter={() => onHover?.(index)}
                onClick={() => onRun(item)}
                icon={Icon && <Icon />}
                label={item.label}
                end={
                  <>
                    {item.detail && (
                      <span className="truncate text-small text-fg-dim">
                        {item.detail}
                      </span>
                    )}
                    {!!item.actions?.length && (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <IconButton
                            label={t("frame.moreTools")}
                            onClick={(event) => event.stopPropagation()}
                          >
                            <KebabHorizontalIcon />
                          </IconButton>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent
                          onClick={(event) => event.stopPropagation()}
                        >
                          {item.actions.map((action) => (
                            <DropdownMenuItem
                              key={action.id}
                              onSelect={() => onRun(action)}
                            >
                              {action.label}
                            </DropdownMenuItem>
                          ))}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                  </>
                }
              />
            );
          })}
        </div>
      ))}
    </div>
  );
}
