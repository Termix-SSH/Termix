import { useEffect, useRef, useState } from "react";
import { useTranslation } from "@/app-api";
import { SearchIcon } from "@/components/icons";
import { OverlayBox, BareInput, FrameRule } from "@/components/frame-kit";
import { useShell } from "@/shell/controller/shell-context";
import { findReady, useFindSections } from "./find";
import { FindList } from "./FindList";
import { useFindKeys } from "@/shell/frame/use-find-keys";

/**
 * "Find anything" as a box over the page, from the shortcut. The same search
 * as the sidebar box, with hosts in it too since the tree may be hidden.
 */
export function FindOverlay() {
  const palette = useShell((shell) => shell.palette);
  if (!palette.isOpen) return null;
  return <FindOverlayBox onClose={palette.close} />;
}

function FindOverlayBox({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const sections = useFindSections(query, { hosts: true });
  // A picked item moves focus itself. Closing without a pick puts focus
  // back where it was (usually a terminal), so typing carries on.
  const ran = useRef(false);
  const [before] = useState(() => document.activeElement);
  const keys = useFindKeys(
    sections,
    () => {
      ran.current = true;
      onClose();
    },
    query,
  );

  useEffect(() => {
    inputRef.current?.focus();
    return () => {
      if (ran.current || !(before instanceof HTMLElement)) return;
      // The page behind stays inert until the whole box is gone.
      queueMicrotask(() => {
        if (before.isConnected) before.focus();
      });
    };
  }, [before]);

  return (
    <OverlayBox
      label={t("frame.find.title")}
      onClose={onClose}
      data-testid="find-overlay"
    >
      <div className="flex h-tab-bar shrink-0 items-center gap-2 px-3">
        <SearchIcon className="size-icon shrink-0 text-fg-dim" />
        <BareInput
          ref={inputRef}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              onClose();
              return;
            }
            keys.onKeyDown(event);
          }}
          {...keys.inputProps}
          placeholder={t("frame.findAnything")}
          aria-label={t("frame.findAnything")}
          className="min-w-0 flex-1 bg-transparent text-medium outline-none placeholder:text-fg-dim"
        />
      </div>
      <FrameRule />
      <div className="min-h-0 flex-1 overflow-y-auto pb-1">
        {sections.length ? (
          <FindList
            sections={sections}
            activeIndex={keys.index}
            onHover={keys.setIndex}
            onRun={keys.run}
          />
        ) : (
          findReady() && (
            <p className="px-3 py-6 text-center text-small text-fg-dim">
              {t("frame.find.nothing", { query })}
            </p>
          )
        )}
      </div>
    </OverlayBox>
  );
}
