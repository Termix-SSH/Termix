import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { fieldClass, fieldHeightClass } from "@/components/control-styles";
import { UnfoldIcon, XIcon } from "@/components/icons";
import { menuButtonClass, menuSearchRowClass } from "@/components/menu-styles";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/popover";
import { SearchBox } from "@/components/search-box";
import { cn } from "@/lib/utils";

/**
 * A field that opens a searchable list and can be cleared. The caller filters
 * and draws the rows.
 */
export function SearchPicker({
  value,
  shown,
  placeholder,
  noneLabel,
  searchLabel,
  emptyLabel,
  search,
  onSearch,
  onEnter,
  onPick,
  children,
}: {
  value: string;
  /** What the field shows while something is picked. */
  shown: ReactNode;
  placeholder: string;
  noneLabel: string;
  searchLabel: string;
  emptyLabel: string;
  search: string;
  onSearch: (search: string) => void;
  /** The value Enter takes, or null. */
  onEnter: () => string | null;
  onPick: (value: string) => void;
  /** The rows. Null when nothing matches. */
  children: (pick: (value: string) => void) => ReactNode;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  function pick(next: string) {
    onPick(next);
    onSearch("");
    setOpen(false);
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <div className="relative min-w-0">
        <PopoverTrigger asChild>
          <button
            type="button"
            className={cn(
              fieldClass,
              fieldHeightClass,
              "flex items-center gap-1",
            )}
          >
            {shown ? (
              <span className="flex items-center gap-1 min-w-0 flex-1">
                {shown}
              </span>
            ) : (
              <span className="flex-1 text-start text-fg-dim">
                {placeholder}
              </span>
            )}
            {value && <span className="size-6 shrink-0" />}
            <UnfoldIcon className="size-3 shrink-0 text-fg-dim" />
          </button>
        </PopoverTrigger>
        {/* Beside the picker, not in it: a button may not hold another one. */}
        {value && (
          <button
            type="button"
            aria-label={t("common.clear")}
            title={t("common.clear")}
            onClick={() => onPick("")}
            className="absolute inset-e-6 top-1/2 inline-flex size-6 -translate-y-1/2 items-center justify-center rounded-control text-fg-dim hover:text-fg"
          >
            <XIcon className="size-3" />
          </button>
        )}
      </div>
      <PopoverContent
        align="start"
        sideOffset={4}
        collisionPadding={8}
        className="menu-box flex w-max min-w-(--radix-popover-trigger-width) max-w-form-width max-h-(--radix-popover-content-available-height) flex-col overflow-hidden p-0"
      >
        <div className={menuSearchRowClass}>
          <SearchBox
            autoFocus
            value={search}
            onChange={onSearch}
            onEnter={() => {
              const first = onEnter();
              if (first !== null) pick(first);
            }}
            placeholder={searchLabel}
          />
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto p-1">
          {value && (
            <button
              type="button"
              onClick={() => pick("")}
              className={cn(menuButtonClass, "text-fg-dim")}
            >
              <XIcon className="size-icon shrink-0" />
              {noneLabel}
            </button>
          )}
          {children(pick) ?? (
            <div className="py-4 text-center text-small text-fg-dim">
              {emptyLabel}
            </div>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
