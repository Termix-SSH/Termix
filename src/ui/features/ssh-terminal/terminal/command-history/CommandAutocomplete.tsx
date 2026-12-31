import React, { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";
import { useTranslation } from "@/app-api";

import { kit } from "@/components/kit-looks";
interface CommandAutocompleteProps {
  suggestions: string[];
  selectedIndex: number;
  onSelect: (command: string) => void;
  position: { top: number; left: number };
  visible: boolean;
}

interface CommandAutosuggestionProps {
  suggestion: string;
  position: { top: number; left: number };
  style?: React.CSSProperties;
  visible: boolean;
}

export function CommandAutosuggestion({
  suggestion,
  position,
  style,
  visible,
}: CommandAutosuggestionProps) {
  if (!visible || !suggestion) {
    return null;
  }

  return (
    <div
      dir="ltr"
      className="pointer-events-none fixed z-[9998] whitespace-pre text-fg-dim"
      style={{
        top: `${position.top}px`,
        left: `${position.left}px`,
        fontVariantLigatures: "none",
        fontFeatureSettings: '"liga" 0, "calt" 0',
        textRendering: "optimizeLegibility",
        WebkitFontSmoothing: "antialiased",
        willChange: "contents",
        ...style,
      }}
    >
      {suggestion}
    </div>
  );
}

export function CommandAutocomplete({
  suggestions,
  selectedIndex,
  onSelect,
  position,
  visible,
}: CommandAutocompleteProps) {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const selectedRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (selectedRef.current && containerRef.current) {
      selectedRef.current.scrollIntoView({
        block: "nearest",
        behavior: "instant",
      });
    }
  }, [selectedIndex]);

  if (!visible || suggestions.length === 0) {
    return null;
  }

  const footerHeight = 32;
  const maxSuggestionsHeight = 240 - footerHeight;

  return (
    <div
      ref={containerRef}
      dir="ltr"
      className={`fixed z-[9999] min-w-menu max-w-dialog flex flex-col overflow-hidden rounded-card ${kit.float}`}
      style={{
        top: `${position.top}px`,
        left: `${position.left}px`,
        maxHeight: "var(--tmx-sidebar)",
      }}
    >
      <div
        className="overflow-y-auto thin-scrollbar"
        style={{ maxHeight: `${maxSuggestionsHeight}px` }}
      >
        {suggestions.map((suggestion, index) => (
          <div
            key={index}
            ref={index === selectedIndex ? selectedRef : null}
            className={cn(
              "px-3 py-1 text-normal font-mono cursor-pointer text-fg",
              kit.hover,
              index === selectedIndex && `text-fg ${kit.hoverFill}`,
            )}
            onClick={() => onSelect(suggestion)}
            onMouseEnter={() => {}}
          >
            {suggestion}
          </div>
        ))}
      </div>
      <div
        className={`px-3 py-1 text-small text-fg-dim shrink-0 ${kit.hoverFill} ${kit.lineTop}`}
      >
        <span className="flex flex-wrap gap-x-3">
          <span>{t("terminal.autocompleteHintComplete")}</span>
          <span>{t("terminal.autocompleteHintNavigate")}</span>
          <span>{t("terminal.autocompleteHintClose")}</span>
        </span>
      </div>
    </div>
  );
}
