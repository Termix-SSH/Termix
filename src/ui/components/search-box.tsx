import * as React from "react";
import { useTranslation } from "react-i18next";
import { SearchIcon, XIcon } from "@/components/icons";
import { fieldHeightClass } from "@/components/control-styles";
import { cn } from "@/lib/utils";

/**
 * The one search field: the icon inside with a gap before the text, the
 * field color, the control corner and height. Escape clears it; a clear
 * button shows once there is text.
 */
export function SearchBox({
  value,
  onChange,
  placeholder,
  label,
  className,
  autoFocus,
  disabled,
  title,
  id,
  inputRef,
  onEnter,
  onKeyDown,
  inputProps,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  /** Read out by screen readers; defaults to the placeholder. */
  label?: string;
  className?: string;
  autoFocus?: boolean;
  disabled?: boolean;
  title?: string;
  id?: string;
  inputRef?: React.Ref<HTMLInputElement>;
  /** Runs on Enter, for searches that ask a server. */
  onEnter?: () => void;
  /** Runs after Escape had its chance to clear the text. */
  onKeyDown?: React.KeyboardEventHandler<HTMLInputElement>;
  /** More for the input, like the combobox attributes. */
  inputProps?: React.InputHTMLAttributes<HTMLInputElement>;
}) {
  const { t } = useTranslation();
  const text = placeholder ?? t("common.search");
  const localRef = React.useRef<HTMLInputElement | null>(null);
  const setRef = (el: HTMLInputElement | null) => {
    localRef.current = el;
    if (typeof inputRef === "function") inputRef(el);
    else if (inputRef)
      (inputRef as React.MutableRefObject<HTMLInputElement | null>).current =
        el;
  };
  return (
    <div
      data-slot="search-box"
      className={cn(
        "flex w-full min-w-0 items-center gap-2 rounded-control line-box bg-field px-2 focus-within:border-focus",
        disabled && "cursor-not-allowed text-fg-dim",
        fieldHeightClass,
        className,
      )}
    >
      <SearchIcon className="pointer-events-none size-icon shrink-0 text-fg-dim" />
      <input
        ref={setRef}
        id={id}
        type="search"
        value={value}
        placeholder={text}
        aria-label={label ?? text}
        title={title}
        autoFocus={autoFocus}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && value) {
            event.preventDefault();
            event.stopPropagation();
            onChange("");
            return;
          }
          if (event.key === "Enter" && onEnter) {
            event.preventDefault();
            onEnter();
            return;
          }
          onKeyDown?.(event);
        }}
        {...inputProps}
        className="h-full min-w-0 flex-1 bg-transparent text-normal text-fg outline-none placeholder:text-fg-dim disabled:cursor-not-allowed [&::-webkit-search-cancel-button]:hidden"
      />
      {value && !disabled && (
        <button
          type="button"
          aria-label={t("common.clear")}
          title={t("common.clear")}
          onClick={() => {
            onChange("");
            localRef.current?.focus({ preventScroll: true });
          }}
          className="-me-1 inline-flex size-6 shrink-0 items-center justify-center rounded-control text-fg-dim hover:text-fg [&_svg]:size-icon"
        >
          <XIcon />
        </button>
      )}
    </div>
  );
}

/**
 * For long lists: the typed text shows at once and the list catches up.
 * `value` is only read when the box appears.
 */
export function DeferredSearchBox({
  value,
  onChange,
  ...props
}: React.ComponentProps<typeof SearchBox>) {
  const [text, setText] = React.useState(value);
  return (
    <SearchBox
      {...props}
      value={text}
      onChange={(next) => {
        setText(next);
        React.startTransition(() => onChange(next));
      }}
    />
  );
}
