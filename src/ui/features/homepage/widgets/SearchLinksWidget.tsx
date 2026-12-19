import { useState } from "react";
import { SearchIcon } from "@/components/icons";
import { useTranslation } from "@/app-api";
import { registerWidget } from "./WidgetRegistry";
import type {
  SearchLinksConfig,
  SearchLinkShortcut,
  WidgetComponentProps,
} from "../types.js";
import { GRID_SIZE } from "../types.js";
import { WidgetTitle } from "@/lib/widget-title";

import { kit } from "@/components/kit-looks";
import { tokenColor } from "@/theme/token-color";
function SearchLinksWidget({
  widget,
  config,
  isReadOnly,
}: WidgetComponentProps<SearchLinksConfig>) {
  const { t } = useTranslation();
  const { shortcuts } = config;
  const [activeIdx, setActiveIdx] = useState<number | null>(null);
  const [query, setQuery] = useState("");

  const handleOpen = (shortcut: SearchLinkShortcut) => {
    if (!query.trim()) return;
    const url = shortcut.queryTemplate.replace(
      "{q}",
      encodeURIComponent(query.trim()),
    );
    window.open(url, "_blank", "noopener,noreferrer");
    setQuery("");
    setActiveIdx(null);
  };

  const handleButtonClick = (i: number) => {
    if (isReadOnly) return;
    if (activeIdx === i) {
      setActiveIdx(null);
      setQuery("");
    } else {
      setActiveIdx(i);
      setQuery("");
    }
  };

  if (shortcuts.length === 0) {
    return (
      <div className="flex items-center justify-center w-full h-full text-small text-fg-dim">
        {t("homepage.noSearchShortcuts")}
      </div>
    );
  }

  return (
    <div className="flex flex-col w-full h-full overflow-hidden">
      <WidgetTitle title={widget.title} icon={<SearchIcon size={12} />} />
      <div className="flex flex-col flex-1 p-2 gap-1 overflow-auto">
        <div className="flex flex-wrap gap-1">
          {shortcuts.map((s, i) => {
            const accent = s.accentColor || tokenColor("accent");
            const isActive = activeIdx === i;
            return (
              <button
                key={i}
                onClick={() => handleButtonClick(i)}
                className={`flex items-center gap-1 px-2 py-1 text-small font-strong ${kit.lineBox}`}
                style={
                  isActive
                    ? {
                        background: accent,
                        borderColor: accent,
                        color: "var(--tmx-accent-fg)",
                      }
                    : {
                        borderColor: `${accent}50`,
                        color: "var(--text-primary, currentColor)",
                      }
                }
              >
                {s.icon && <span className="text-small">{s.icon}</span>}
                {s.label}
              </button>
            );
          })}
        </div>

        {activeIdx !== null && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleOpen(shortcuts[activeIdx]);
            }}
            className={`flex items-center gap-1 px-2 py-1 ${kit.lineBox}`}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <input
              autoFocus
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("homepage.searchQueryPlaceholder")}
              className="flex-1 bg-transparent text-small text-fg placeholder:text-fg-dim outline-none border-none"
            />
            <button
              type="submit"
              className="text-small font-strong text-link hover:opacity-80"
            >
              {t("homepage.searchGo")}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

registerWidget<SearchLinksConfig>({
  id: "search_links",
  name: "Search Shortcuts",
  description: "Quick buttons to search different engines",
  category: "links",
  icon: <SearchIcon size={16} />,
  defaultConfig: { shortcuts: [] },
  defaultSize: { w: GRID_SIZE * 10, h: GRID_SIZE * 7 },
  minSize: { w: GRID_SIZE * 4, h: GRID_SIZE * 3 },
  component: SearchLinksWidget,
});
