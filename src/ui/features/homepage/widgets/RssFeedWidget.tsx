import { timeAgo, formatDate } from "@/lib/format";
import { useEffect, useState } from "react";
import { LinkExternalIcon, RssIcon } from "@/components/icons";
import { usePluginApi, useTranslation } from "@/app-api";
import { registerWidget } from "./WidgetRegistry";
import type { RssFeedConfig, WidgetComponentProps } from "../types.js";
import { GRID_SIZE } from "../types.js";
import { WidgetTitle } from "@/components/widget-title";
import { LoadingState } from "@/components/loading-state";

import { widgetErrorKey } from "./widget-error.js";
import { kit } from "@/components/kit-looks";
interface RssItem {
  title: string;
  link: string;
  pubDate: string | null;
  description: string | null;
}

function itemDate(pubDate: string | null, language: string): string {
  const date = new Date(pubDate ?? "");
  if (Number.isNaN(date.getTime())) return "";
  if (Date.now() - date.getTime() < 7 * 86_400_000)
    return timeAgo(date, language, "narrow");
  return formatDate(date, { month: "short", year: false });
}

function RssFeedWidget({
  widget,
  config,
  isReadOnly,
}: WidgetComponentProps<RssFeedConfig>) {
  const { t, language } = useTranslation();
  const api = usePluginApi();
  const { feedUrl, maxItems, showDescription } = config;
  const [items, setItems] = useState<RssItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!feedUrl) return;
    let cancelled = false;
    const fetchFeed = async () => {
      try {
        setLoading(true);
        setError(null);
        const res = await api.get<RssItem[]>("/rss", {
          params: { url: feedUrl, max: maxItems ?? 10 },
        });
        if (!cancelled) setItems(res.data);
      } catch (failure) {
        if (!cancelled) {
          setError(widgetErrorKey(failure, "homepage.rssLoadError"));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    fetchFeed();
    return () => {
      cancelled = true;
    };
  }, [api, feedUrl, maxItems]);

  if (!feedUrl) {
    return (
      <div className="flex flex-col items-center justify-center w-full h-full gap-2 text-fg-dim">
        <RssIcon size={24} />
        <span className="text-small">{t("homepage.rssNoFeedUrl")}</span>
      </div>
    );
  }

  if (loading && items.length === 0) {
    return <LoadingState compact label={t("common.loading")} />;
  }

  if (error) {
    return (
      <div className="flex items-center justify-center w-full h-full text-small text-error p-3 text-center">
        {t(error)}
      </div>
    );
  }

  return (
    <div className="flex flex-col w-full h-full overflow-hidden">
      <WidgetTitle
        title={widget.title || t("homepage.widgetRssName")}
        icon={<RssIcon size={12} />}
      />

      {/* Items */}
      <div className="flex-1 overflow-y-auto">
        {items.length === 0 ? (
          <div className="flex items-center justify-center h-full text-small text-fg-dim">
            {t("homepage.rssNoItems")}
          </div>
        ) : (
          items.map((item, i) => (
            <div key={i} className={`last:border-0 ${kit.lineBottom}`}>
              <a
                href={item.link || undefined}
                target="_blank"
                rel="noopener noreferrer"
                className={`flex flex-col px-3 py-2 gap-1 no-underline ${kit.hover} ${isReadOnly ? "pointer-events-none" : ""}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="text-small font-strong text-fg line-clamp-2 flex-1">
                    {item.title}
                  </span>
                  <LinkExternalIcon
                    size={12}
                    className="text-fg-dim shrink-0 mt-0"
                  />
                </div>
                {showDescription && item.description && (
                  <span className="text-small text-fg-dim line-clamp-2">
                    {item.description}
                  </span>
                )}
                {item.pubDate && (
                  <span className="text-small text-fg-dim">
                    {itemDate(item.pubDate, language)}
                  </span>
                )}
              </a>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

registerWidget<RssFeedConfig>({
  id: "rss_feed",
  name: "RSS Feed",
  description: "Display items from an RSS or Atom feed",
  category: "links",
  icon: <RssIcon size={16} />,
  defaultConfig: { feedUrl: "", maxItems: 10, showDescription: false },
  defaultSize: { w: GRID_SIZE * 10, h: GRID_SIZE * 10 },
  minSize: { w: GRID_SIZE * 2, h: GRID_SIZE * 2 },
  component: RssFeedWidget,
});
