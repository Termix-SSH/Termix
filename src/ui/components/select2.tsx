import { useTranslation } from "react-i18next";
import * as React from "react";
import { CheckIcon, ChevronDownIcon, SearchIcon } from "@/components/icons";
import { fieldClass, fieldHeightClass } from "@/components/control-styles";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/popover";
import { cn } from "@/lib/utils";

type Select2Option = {
  value: string;
  label: string;
  disabled: boolean;
  hidden: boolean;
  group?: string;
};

type Select2Props = Omit<
  React.ButtonHTMLAttributes<HTMLButtonElement>,
  "value" | "defaultValue" | "onChange"
> &
  Pick<
    React.SelectHTMLAttributes<HTMLSelectElement>,
    "value" | "defaultValue" | "onChange" | "required"
  > & {
    placeholder?: string;
    align?: "start" | "center" | "end";
    contentClassName?: string;
  };

function getText(children: React.ReactNode): string {
  return React.Children.toArray(children)
    .map((child) => {
      if (typeof child === "string" || typeof child === "number") {
        return String(child);
      }
      if (React.isValidElement<{ children?: React.ReactNode }>(child)) {
        return getText(child.props.children);
      }
      return "";
    })
    .join("")
    .trim();
}

function getOptions(
  children: React.ReactNode,
  group?: string,
): Select2Option[] {
  return React.Children.toArray(children).flatMap((child) => {
    if (!React.isValidElement(child)) return [];

    if (child.type === "optgroup") {
      const props =
        child.props as React.OptgroupHTMLAttributes<HTMLOptGroupElement>;
      return getOptions(props.children, props.label);
    }

    if (child.type !== "option") return [];

    const props = child.props as React.OptionHTMLAttributes<HTMLOptionElement>;
    const label = props.label ?? getText(props.children);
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

function createSelectChangeEvent(
  value: string,
  name: string | undefined,
): React.ChangeEvent<HTMLSelectElement> {
  return {
    target: { value, name },
    currentTarget: { value, name },
  } as React.ChangeEvent<HTMLSelectElement>;
}

function Select2({
  className,
  children,
  value,
  defaultValue,
  onChange,
  disabled,
  placeholder,
  align = "start",
  contentClassName,
  name,
  id,
  required,
  "aria-label": ariaLabel,
  ...props
}: Select2Props) {
  const { t } = useTranslation();
  const options = React.useMemo(() => getOptions(children), [children]);
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [uncontrolledValue, setUncontrolledValue] = React.useState(
    String(defaultValue ?? ""),
  );

  const currentValue =
    value === undefined ? uncontrolledValue : String(value ?? "");
  const selected = options.find((option) => option.value === currentValue);
  const visibleOptions = options.filter((option) => !option.hidden);
  const normalizedQuery = query.trim().toLowerCase();
  const filteredOptions = visibleOptions.filter((option) => {
    if (!normalizedQuery) return true;
    return (
      option.label.toLowerCase().includes(normalizedQuery) ||
      option.value.toLowerCase().includes(normalizedQuery) ||
      option.group?.toLowerCase().includes(normalizedQuery)
    );
  });

  const selectValue = (nextValue: string) => {
    if (value === undefined) setUncontrolledValue(nextValue);
    onChange?.(createSelectChangeEvent(nextValue, name));
    setOpen(false);
    setQuery("");
  };

  React.useEffect(() => {
    if (!open) setQuery("");
  }, [open]);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <select
        name={name}
        value={currentValue}
        disabled={disabled}
        required={required}
        aria-hidden="true"
        className="sr-only"
        tabIndex={-1}
        onChange={(event) => selectValue(event.target.value)}
      >
        {children}
      </select>
      <PopoverTrigger asChild>
        <button
          type="button"
          id={id}
          name={name}
          disabled={disabled}
          aria-label={ariaLabel}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-required={required}
          className={cn(
            fieldClass,
            fieldHeightClass,
            "flex items-center justify-between gap-2",
            className,
          )}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" || event.key === "Enter") {
              event.preventDefault();
              setOpen(true);
            }
          }}
          {...props}
        >
          <span
            className={cn(
              "min-w-0 flex-1 truncate text-left",
              !selected && "text-fg-dim",
            )}
          >
            {selected?.label || placeholder || t("common.selectOption")}
          </span>
          <ChevronDownIcon className="size-icon shrink-0 text-fg-dim" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align={align}
        style={{ width: "var(--radix-popover-trigger-width)" }}
        className={cn("z-50 w-auto min-w-menu p-0", contentClassName)}
      >
        <div className="flex items-center gap-2 px-2 line-b">
          <SearchIcon className="size-icon shrink-0 text-fg-dim" />
          {/* No autoFocus: it scrolls the page before the popover is placed.
              The popover focuses its first field itself, without scrolling. */}
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            aria-label={t("common.search")}
            placeholder={t("common.search")}
            className="h-control w-full bg-frame text-normal text-fg outline-none placeholder:text-fg-dim"
          />
        </div>
        <div
          role="listbox"
          aria-label={ariaLabel ?? placeholder ?? t("common.selectOption")}
          className="max-h-dialog overflow-y-auto p-1 thin-scrollbar"
        >
          {filteredOptions.length === 0 ? (
            <div className="px-2 py-4 text-center text-normal text-fg-dim">
              {t("common.noResults")}
            </div>
          ) : (
            filteredOptions.map((option, index) => {
              const showGroup =
                option.group &&
                filteredOptions
                  .slice(0, index)
                  .every((previous) => previous.group !== option.group);
              const isSelected = option.value === currentValue;
              return (
                <React.Fragment key={`${option.group ?? ""}:${option.value}`}>
                  {showGroup && (
                    <div className="flex h-row items-center px-2 text-small text-fg-dim">
                      {option.group}
                    </div>
                  )}
                  <button
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    disabled={option.disabled}
                    className={cn(
                      "flex h-row w-full items-center gap-2 rounded-control px-2 text-left text-normal text-fg outline-none hover:bg-hover focus-visible:bg-hover disabled:pointer-events-none disabled:text-fg-dim",
                      isSelected &&
                        "bg-selected text-selected-fg hover:bg-selected",
                    )}
                    onClick={() => selectValue(option.value)}
                  >
                    <span className="min-w-0 flex-1 truncate">
                      {option.label}
                    </span>
                    {isSelected && <CheckIcon className="size-icon shrink-0" />}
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

export { Select2 };
