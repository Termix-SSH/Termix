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
import { useEffect, useState, type KeyboardEvent } from "react";
import { cn } from "@/lib/utils";
import { flattenSections, type FindItem, type FindSection } from "./find";

/** Arrow keys and Enter for a search box over a find list. */
export function useFindKeys(
  sections: FindSection[],
  onDone?: () => void,
  resetOn?: unknown,
) {
  const items = flattenSections(sections);
  const [index, setIndex] = useState(0);
  useEffect(() => setIndex(0), [resetOn]);
  const run = (item: FindItem | undefined) => {
    if (!item || item.disabled) return;
    item.run();
    onDone?.();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (!items.length) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setIndex((at) => (at + 1) % items.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setIndex((at) => (at - 1 + items.length) % items.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      run(items[Math.min(index, items.length - 1)]);
    }
  };
  return { index, setIndex, onKeyDown, run, items };
}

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
