import { useTranslation } from "@/app-api";
import { BookmarkIcon, LinkExternalIcon } from "@/components/icons";
import { registerWidget } from "./WidgetRegistry";
import type { BookmarkListConfig, WidgetComponentProps } from "../types.js";
import { GRID_SIZE } from "../types.js";

import { kit } from "@/components/kit-looks";
function BookmarkListWidget({
  config,
  widget,
  isReadOnly,
}: WidgetComponentProps<BookmarkListConfig>) {
  const { t } = useTranslation();
  const { links } = config;

  return (
    <div className="w-full h-full flex flex-col overflow-hidden">
      {widget.title && (
        <div
          className={`flex items-center gap-2 px-3 py-1 shrink-0 ${kit.lineBottom}`}
        >
          <BookmarkIcon size={12} className="text-accent shrink-0" />
          <span className="text-small font-strong text-fg-dim truncate">
            {widget.title}
          </span>
        </div>
      )}
      <div className="flex-1 overflow-auto p-3 gap-1 flex flex-col">
        {links.length === 0 && (
          <span className="text-small text-fg-dim italic">
            {t("homepage.noBookmarks")}
          </span>
        )}
        {links.map((link, i) =>
          isReadOnly ? (
            <div
              key={i}
              className="flex items-center gap-2 text-small text-fg py-1"
            >
              <BookmarkIcon size={12} className="text-fg-dim shrink-0" />
              <span className="truncate">{link.label || link.url}</span>
            </div>
          ) : (
            <a
              key={i}
              href={link.url}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-2 text-small text-fg hover:text-link py-1 no-underline group"
            >
              <BookmarkIcon size={12} className="text-fg-dim shrink-0" />
              <span className="truncate flex-1">{link.label || link.url}</span>
              <LinkExternalIcon
                size={12}
                className="text-fg-dim group-hover:text-fg-dim shrink-0"
              />
            </a>
          ),
        )}
      </div>
    </div>
  );
}

registerWidget<BookmarkListConfig>({
  id: "bookmark_list",
  name: "Bookmarks",
  description: "A list of quick links",
  category: "links",
  icon: <BookmarkIcon size={16} />,
  defaultConfig: { links: [] },
  defaultSize: { w: GRID_SIZE * 9, h: GRID_SIZE * 10 },
  minSize: { w: GRID_SIZE * 2, h: GRID_SIZE * 2 },
  component: BookmarkListWidget,
});
