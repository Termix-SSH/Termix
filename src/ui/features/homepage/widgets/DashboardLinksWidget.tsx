import { useEffect, useState, useRef } from "react";
import { LinkExternalIcon, LinkIcon } from "@/components/icons";
import { usePluginApi, useTranslation } from "@/app-api";
import { registerWidget } from "./WidgetRegistry";
import type {
  DashboardLinksConfig,
  ServiceLinkRecord,
  WidgetComponentProps,
} from "../types.js";
import { GRID_SIZE } from "../types.js";
import { WidgetTitle } from "@/lib/widget-title";
import { LoadingState } from "@/components/loading-state";
import { useRemoteImage } from "@/lib/remote-image";

import { kit } from "@/components/kit-looks";
function getFaviconUrl(url: string): string {
  try {
    const domain = new URL(url).hostname;
    return `https://www.google.com/s2/favicons?sz=32&domain_url=${encodeURIComponent(domain)}`;
  } catch {
    return "";
  }
}

function LinkTile({
  link,
  showIcons,
  isReadOnly,
}: {
  link: ServiceLinkRecord;
  showIcons: boolean;
  isReadOnly?: boolean;
}) {
  const [imgFailed, setImgFailed] = useState(false);
  const mouseDownRef = useRef<{ x: number; y: number } | null>(null);
  const faviconUrl = showIcons ? getFaviconUrl(link.url) : null;
  const faviconSrc = useRemoteImage(faviconUrl, "/plugins/homepage/image");

  const content = (
    <div
      className={`group flex items-center gap-2 px-2 py-1 overflow-hidden ${kit.hover} ${kit.lineBottom}`}
    >
      {showIcons &&
        (faviconSrc && !imgFailed ? (
          <img
            src={faviconSrc}
            alt=""
            className="w-4 h-4 shrink-0 object-contain"
            onError={() => setImgFailed(true)}
          />
        ) : (
          <LinkExternalIcon size={12} className="shrink-0 text-fg-dim" />
        ))}
      <span className="text-small font-strong text-fg truncate flex-1">
        {link.label}
      </span>
    </div>
  );

  if (isReadOnly || !link.url) return content;

  return (
    <a
      href={link.url}
      target="_blank"
      rel="noopener noreferrer"
      className="block no-underline"
      onMouseDown={(e) => {
        mouseDownRef.current = { x: e.clientX, y: e.clientY };
      }}
      onClick={(e) => {
        const s = mouseDownRef.current;
        if (
          s &&
          (Math.abs(e.clientX - s.x) > 4 || Math.abs(e.clientY - s.y) > 4)
        )
          e.preventDefault();
        mouseDownRef.current = null;
      }}
    >
      {content}
    </a>
  );
}

function DashboardLinksWidget({
  widget,
  config,
  isReadOnly,
}: WidgetComponentProps<DashboardLinksConfig>) {
  const { t } = useTranslation();
  const api = usePluginApi();
  const { showIcons, columns, maxItems } = config;
  const [links, setLinks] = useState<ServiceLinkRecord[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api
      .get("/service-links")
      .then((res) => {
        const data = res.data as ServiceLinkRecord[];
        setLinks(maxItems ? data.slice(0, maxItems) : data);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [maxItems]);

  if (loading) return <LoadingState compact label={t("common.loading")} />;
  if (links.length === 0)
    return (
      <div className="flex items-center justify-center w-full h-full text-small text-fg-dim">
        {t("homepage.noDashboardLinks")}
      </div>
    );

  const colClass =
    columns === 1
      ? "grid-cols-1"
      : columns === 2
        ? "grid-cols-2"
        : "grid-cols-3";

  return (
    <div className="flex flex-col w-full h-full overflow-hidden">
      <WidgetTitle title={widget.title} icon={<LinkIcon size={12} />} />
      <div className={`grid ${colClass} flex-1 overflow-auto content-start`}>
        {links.map((link) => (
          <LinkTile
            key={link.id}
            link={link}
            showIcons={showIcons}
            isReadOnly={isReadOnly}
          />
        ))}
      </div>
    </div>
  );
}

registerWidget<DashboardLinksConfig>({
  id: "dashboard_links",
  name: "Dashboard Links",
  description: "Shows your saved dashboard service links",
  category: "links",
  icon: <LinkIcon size={16} />,
  defaultConfig: { showIcons: true, columns: 1 },
  defaultSize: { w: GRID_SIZE * 10, h: GRID_SIZE * 8 },
  minSize: { w: GRID_SIZE * 4, h: GRID_SIZE * 3 },
  component: DashboardLinksWidget,
});
