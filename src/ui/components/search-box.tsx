import * as React from "react";
import { useTranslation } from "react-i18next";
import { SearchIcon, XIcon } from "@/components/icons";
import { fieldHeightClass } from "@/components/control-styles";
import { cn } from "@/lib/utils";

/**
 * A search field with the icon inside. Escape clears it; a clear button
 * shows once there is text.
 */
export function SearchBox({
  value,
  onChange,
  placeholder,
  label,
  className,
  autoFocus,
  onKeyDown,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  /** Read out by screen readers; defaults to the placeholder. */
  label?: string;
  className?: string;
  autoFocus?: boolean;
  /** Runs after Escape had its chance to clear the text. */
  onKeyDown?: React.KeyboardEventHandler<HTMLInputElement>;
}) {
  const { t } = useTranslation();
  const text = placeholder ?? t("common.search");
  return (
    <div
      data-slot="search-box"
      className={cn(
        "flex w-full min-w-0 items-center gap-2 rounded-control line-box bg-content px-2 focus-within:border-focus",
        fieldHeightClass,
        className,
      )}
    >
      <SearchIcon className="pointer-events-none size-icon shrink-0 text-fg-dim" />
      <input
        type="search"
        value={value}
        placeholder={text}
        aria-label={label ?? text}
        autoFocus={autoFocus}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && value) {
            event.preventDefault();
            event.stopPropagation();
            onChange("");
            return;
          }
          onKeyDown?.(event);
        }}
        className="h-full min-w-0 flex-1 text-normal text-fg outline-none placeholder:text-fg-dim [&::-webkit-search-cancel-button]:hidden"
      />
      {value && (
        <button
          type="button"
          aria-label={t("common.clear", { defaultValue: "Clear" })}
          onClick={() => onChange("")}
          className="inline-flex size-icon shrink-0 items-center justify-center rounded-control text-fg-dim hover:text-fg [&_svg]:size-full"
        >
          <XIcon />
        </button>
      )}
    </div>
  );
}
