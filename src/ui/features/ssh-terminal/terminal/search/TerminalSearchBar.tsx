import React from "react";
import { ChevronDown, ChevronUp, Layers, X } from "lucide-react";
import { Input } from "@/components/input";
import { Button } from "@/components/button";

import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/tooltip";
import { cn } from "@/lib/utils";
import { useTranslation } from "@/app-api";

interface TerminalSearchBarProps {
  visible: boolean;
  query: string;
  onQueryChange: (query: string) => void;
  onFindNext: () => void;
  onFindPrevious: () => void;
  onClose: () => void;
  caseSensitive: boolean;
  onToggleCaseSensitive: () => void;
  wholeWord: boolean;
  onToggleWholeWord: () => void;
  regex: boolean;
  onToggleRegex: () => void;
  resultIndex: number;
  resultCount: number;
  inputRef: React.RefObject<HTMLInputElement | null>;
  allTerminals?: boolean;
  /** Left out for a terminal outside a tab. */
  onToggleAllTerminals?: () => void;
  /** Results from all terminals, under the bar. */
  children?: React.ReactNode;
}

interface SearchToggleProps {
  label: string;
  active: boolean;
  onClick: () => void;
  className?: string;
  children: React.ReactNode;
}

function SearchToggle({
  label,
  active,
  onClick,
  className,
  children,
}: SearchToggleProps) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={label}
          aria-pressed={active}
          onClick={onClick}
          className={cn(
            "font-mono text-small leading-none text-muted-foreground",
            active && "bg-selected text-selected-fg",
            className,
          )}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={6}>
        {label}
      </TooltipContent>
    </Tooltip>
  );
}

export function TerminalSearchBar({
  visible,
  query,
  onQueryChange,
  onFindNext,
  onFindPrevious,
  onClose,
  caseSensitive,
  onToggleCaseSensitive,
  wholeWord,
  onToggleWholeWord,
  regex,
  onToggleRegex,
  resultIndex,
  resultCount,
  inputRef,
  allTerminals = false,
  onToggleAllTerminals,
  children,
}: TerminalSearchBarProps) {
  const { t } = useTranslation();

  if (!visible) {
    return null;
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      if (e.shiftKey) {
        onFindPrevious();
      } else {
        onFindNext();
      }
      return;
    }

    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
      return;
    }

    // Stop keys like Ctrl+C/Ctrl+V from bubbling up to xterm's document-level
    // paste/clipboard handling while the search input is focused.
    e.stopPropagation();
  };

  const hasQuery = query.length > 0;
  const noResults = hasQuery && resultCount === 0;
  const resultLabel = !hasQuery
    ? ""
    : resultCount === 0
      ? t("terminal.searchNoResults")
      : t("terminal.searchResultCount", {
          index: resultIndex + 1,
          count: resultCount,
        });

  return (
    <TooltipProvider delayDuration={500}>
      <div
        data-area="float"
        className="absolute top-0 right-0 z-50 flex max-w-full flex-col gap-1 rounded-card line-box bg-frame p-1 shadow-menu"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex flex-wrap items-center gap-1">
          <div className="relative flex items-center">
            <Input
              ref={inputRef}
              value={query}
              onChange={(e) => onQueryChange(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={t("terminal.searchPlaceholder")}
              aria-label={t("terminal.searchPlaceholder")}
              className={cn(
                "h-control w-menu pr-6 font-mono",
                noResults &&
                  "border-destructive focus-visible:border-destructive focus-visible:ring-destructive/20",
              )}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
            />
            <span
              className={cn(
                "pointer-events-none absolute right-2 font-mono text-small tabular-nums select-none",
                noResults ? "text-destructive" : "text-muted-foreground",
              )}
            >
              {resultLabel}
            </span>
          </div>

          <div className="flex items-center gap-0.5">
            <SearchToggle
              label={t("terminal.searchCaseSensitive")}
              active={caseSensitive}
              onClick={onToggleCaseSensitive}
            >
              Aa
            </SearchToggle>
            <SearchToggle
              label={t("terminal.searchWholeWord")}
              active={wholeWord}
              onClick={onToggleWholeWord}
              className="underline underline-offset-2"
            >
              ab
            </SearchToggle>
            <SearchToggle
              label={t("terminal.searchRegex")}
              active={regex}
              onClick={onToggleRegex}
            >
              .*
            </SearchToggle>
            {onToggleAllTerminals && (
              <SearchToggle
                label={t("terminalTools.find.all")}
                active={allTerminals}
                onClick={onToggleAllTerminals}
              >
                <Layers />
              </SearchToggle>
            )}
          </div>

          <div className="flex items-center gap-0.5">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label={t("terminal.searchPrevious")}
                  disabled={!hasQuery || resultCount === 0}
                  onClick={onFindPrevious}
                >
                  <ChevronUp />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom" sideOffset={6}>
                {t("terminal.searchPrevious")}
              </TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label={t("terminal.searchNext")}
                  disabled={!hasQuery || resultCount === 0}
                  onClick={onFindNext}
                >
                  <ChevronDown />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom" sideOffset={6}>
                {t("terminal.searchNext")}
              </TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label={t("terminal.searchClose")}
                  onClick={onClose}
                >
                  <X />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom" sideOffset={6}>
                {t("terminal.searchClose")}
              </TooltipContent>
            </Tooltip>
          </div>
        </div>
        {children}
      </div>
    </TooltipProvider>
  );
}
