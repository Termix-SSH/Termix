import * as React from "react";
import { useTranslation } from "react-i18next";
import { CheckIcon, ChevronDownIcon } from "@/components/icons";
import { fieldClass, fieldHeightClass } from "@/components/control-styles";
import { menuItemClass, menuLabelClass } from "@/components/menu-styles";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/popover";
import { SearchBox } from "@/components/search-box";
import { useRowLabel } from "@/components/row-label";
import { cn } from "@/lib/utils";

export type SelectOption = {
  value: string;
  label: string;
  group?: string;
  icon?: React.ReactNode;
  disabled?: boolean;
  hidden?: boolean;
};

/** Lists longer than this get a search box when `searchable` is "auto". */
const SEARCH_FROM = 8;

type SelectProps = Omit<
  React.ButtonHTMLAttributes<HTMLButtonElement>,
  "value" | "defaultValue" | "onChange" | "children"
> & {
  value?: string | number | null;
  defaultValue?: string | number;
  onValueChange?: (value: string) => void;
  /** The native select's event, for callers written for `<select>`. */
  onChange?: (event: React.ChangeEvent<HTMLSelectElement>) => void;
  options?: readonly SelectOption[];
  /** `<option>` and `<optgroup>` children, read like a native select. */
  children?: React.ReactNode;
  placeholder?: string;
  searchable?: boolean | "auto";
  /** An icon at the start of the trigger, like a sort or columns icon. */
  icon?: React.ReactNode;
  align?: "start" | "center" | "end";
  contentClassName?: string;
  required?: boolean;
  /** Opens the list on first render; for the gallery. */
  defaultOpen?: boolean;
};

function textOf(children: React.ReactNode): string {
  return React.Children.toArray(children)
    .map((child) => {
      if (typeof child === "string" || typeof child === "number") {
        return String(child);
      }
      if (React.isValidElement<{ children?: React.ReactNode }>(child)) {
        return textOf(child.props.children);
      }
      return "";
    })
    .join("")
    .trim();
}

function optionsOf(children: React.ReactNode, group?: string): SelectOption[] {
  return React.Children.toArray(children).flatMap((child) => {
    if (!React.isValidElement(child)) return [];
    if (child.type === React.Fragment) {
      return optionsOf(
        (child.props as { children?: React.ReactNode }).children,
        group,
      );
    }
    if (child.type === "optgroup") {
      const props =
        child.props as React.OptgroupHTMLAttributes<HTMLOptGroupElement>;
      return optionsOf(props.children, props.label);
    }
    if (child.type !== "option") return [];
    const props = child.props as React.OptionHTMLAttributes<HTMLOptionElement>;
    const label = props.label ?? textOf(props.children);
    return [
      {
        value: String(props.value ?? label),
        label,
        disabled: Boolean(props.disabled),
        hidden: Boolean(props.hidden),
        group,
      },
    ];
  });
}

function changeEvent(
  value: string,
  name: string | undefined,
): React.ChangeEvent<HTMLSelectElement> {
  return {
    target: { value, name },
    currentTarget: { value, name },
  } as React.ChangeEvent<HTMLSelectElement>;
}

/**
 * The one select. The trigger is a field (field color, control corner); the
 * list is the menu float, with a search box when the list is long. Takes
 * `options` or native `<option>` children, and `onValueChange` or the
 * native `onChange`. A hidden native select keeps forms and tests working.
 */
function Select({
  className,
  children,
  options: optionList,
  value,
  defaultValue,
  onValueChange,
  onChange,
  disabled,
  placeholder,
  searchable = "auto",
  icon,
  align = "start",
  contentClassName,
  name,
  id,
  required,
  defaultOpen = false,
  "aria-label": ariaLabel,
  ...props
}: SelectProps) {
  const { t } = useTranslation();
  const rowLabel = useRowLabel({ id, "aria-label": ariaLabel });
  const options = React.useMemo(
    () => optionList ?? optionsOf(children),
    [optionList, children],
  );
  const [open, setOpen] = React.useState(defaultOpen);
  const [query, setQuery] = React.useState("");
  const [ownValue, setOwnValue] = React.useState(String(defaultValue ?? ""));
  const listRef = React.useRef<HTMLDivElement>(null);
  const searchRef = React.useRef<HTMLInputElement>(null);
  const listId = React.useId();

  const current = value === undefined ? ownValue : String(value ?? "");
  const selected = options.find((option) => option.value === current);
  const shown = options.filter((option) => !option.hidden);
  const withSearch =
    searchable === "auto" ? shown.length > SEARCH_FROM : searchable;
  const needle = query.trim().toLowerCase();
  const filtered = needle
    ? shown.filter(
        (option) =>
          option.label.toLowerCase().includes(needle) ||
          option.value.toLowerCase().includes(needle) ||
          option.group?.toLowerCase().includes(needle),
      )
    : shown;

  const pick = (next: string) => {
    if (value === undefined) setOwnValue(next);
    onValueChange?.(next);
    onChange?.(changeEvent(next, name));
    setOpen(false);
    setQuery("");
  };

  const optionButtons = () =>
    Array.from(
      listRef.current?.querySelectorAll<HTMLButtonElement>(
        "[role=option]:not(:disabled)",
      ) ?? [],
    );

  const focusOption = (where: "selected" | "first" | "last" | number) => {
    const buttons = optionButtons();
    if (buttons.length === 0) return;
    let target: HTMLButtonElement | undefined;
    if (where === "first") target = buttons[0];
    else if (where === "last") target = buttons[buttons.length - 1];
    else if (where === "selected")
      target =
        buttons.find((b) => b.getAttribute("aria-selected") === "true") ??
        buttons[0];
    else target = buttons[Math.max(0, Math.min(buttons.length - 1, where))];
    target?.focus({ preventScroll: false });
  };

  const onListKey = (event: React.KeyboardEvent) => {
    const buttons = optionButtons();
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "ArrowDown") {
      event.preventDefault();
      focusOption(at < 0 ? "first" : at + 1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (at <= 0 && withSearch)
        searchRef.current?.focus({ preventScroll: true });
      else focusOption(at - 1);
    } else if (event.key === "Home" && at >= 0) {
      event.preventDefault();
      focusOption("first");
    } else if (event.key === "End" && at >= 0) {
      event.preventDefault();
      focusOption("last");
    } else if (
      !withSearch &&
      event.key.length === 1 &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey
    ) {
      const key = event.key.toLowerCase();
      const from = at + 1;
      const order = [...buttons.slice(from), ...buttons.slice(0, from)];
      order
        .find((b) => b.textContent?.trim().toLowerCase().startsWith(key))
        ?.focus();
    }
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery("");
      }}
    >
      <select
        name={name}
        value={current}
        disabled={disabled}
        required={required}
        aria-hidden="true"
        data-check-borders="skip"
        className="sr-only"
        tabIndex={-1}
        onChange={(event) => pick(event.target.value)}
      >
        {!selected && <option value={current} />}
        {options.map((option) => (
          <option
            key={`${option.group ?? ""}:${option.value}`}
            value={option.value}
            disabled={option.disabled}
          >
            {option.label}
          </option>
        ))}
      </select>
      <PopoverTrigger asChild>
        <button
          type="button"
          role="combobox"
          id={id}
          disabled={disabled}
          aria-label={ariaLabel}
          aria-labelledby={ariaLabel ? undefined : rowLabel}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-required={required}
          data-slot="select-trigger"
          className={cn(
            fieldClass,
            fieldHeightClass,
            "flex items-center justify-between gap-2 whitespace-nowrap",
            className,
          )}
          onKeyDown={(event) => {
            if (
              event.key === "ArrowDown" ||
              event.key === "ArrowUp" ||
              event.key === "Enter"
            ) {
              event.preventDefault();
              setOpen(true);
            }
          }}
          {...props}
        >
          {icon && (
            <span className="flex shrink-0 text-fg-dim [&_svg]:size-icon">
              {icon}
            </span>
          )}
          {selected?.icon && !icon && (
            <span className="flex shrink-0 [&_svg]:size-icon">
              {selected.icon}
            </span>
          )}
          <span
            className={cn(
              "min-w-0 flex-1 truncate text-start",
              !selected && "text-fg-dim",
            )}
          >
            {selected?.label || placeholder || t("common.selectOption")}
          </span>
          <ChevronDownIcon className="size-icon shrink-0 text-fg-dim" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        data-slot="select-content"
        align={align}
        style={{
          minWidth: "var(--radix-popover-trigger-width)",
          maxHeight: "var(--radix-popover-content-available-height)",
        }}
        className={cn(
          "menu-box flex w-auto min-w-menu max-w-picker flex-col p-0",
          contentClassName,
        )}
        onOpenAutoFocus={(event) => {
          // Focus without scrolling: the page must not jump before the
          // popover is placed.
          event.preventDefault();
          if (withSearch) searchRef.current?.focus({ preventScroll: true });
          else {
            const buttons = optionButtons();
            (
              buttons.find((b) => b.getAttribute("aria-selected") === "true") ??
              buttons[0]
            )?.focus({ preventScroll: true });
          }
        }}
        onKeyDown={onListKey}
      >
        {withSearch && (
          <div className="shrink-0 p-1 line-b">
            <SearchBox
              value={query}
              onChange={setQuery}
              inputRef={searchRef}
              onEnter={() => {
                const first = filtered.find((option) => !option.disabled);
                if (first) pick(first.value);
              }}
            />
          </div>
        )}
        <div
          ref={listRef}
          id={listId}
          role="listbox"
          aria-label={ariaLabel ?? placeholder ?? t("common.selectOption")}
          className="min-h-0 overflow-y-auto p-1 thin-scrollbar"
        >
          {filtered.length === 0 ? (
            <div className="px-2 py-4 text-center text-normal text-fg-dim">
              {t("common.noResults")}
            </div>
          ) : (
            filtered.map((option, index) => {
              const groupStart =
                option.group &&
                filtered
                  .slice(0, index)
                  .every((previous) => previous.group !== option.group);
              const isSelected = option.value === current;
              return (
                <React.Fragment key={`${option.group ?? ""}:${option.value}`}>
                  {groupStart && (
                    <div className={menuLabelClass}>{option.group}</div>
                  )}
                  <button
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    disabled={option.disabled}
                    data-disabled={option.disabled ? "" : undefined}
                    className={cn(
                      menuItemClass,
                      "w-full pe-control text-start hover:bg-hover focus-visible:bg-hover focus-visible:outline-none",
                    )}
                    onClick={() => pick(option.value)}
                  >
                    {option.icon}
                    <span className="min-w-0 flex-1 truncate">
                      {option.label}
                    </span>
                    {isSelected && (
                      <span className="pointer-events-none absolute inset-e-2 flex items-center">
                        <CheckIcon />
                      </span>
                    )}
                  </button>
                </React.Fragment>
              );
            })
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

export { Select };
