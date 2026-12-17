import { useRef, useState, useEffect } from "react";
import { LinkExternalIcon } from "@/components/icons";
import { registerWidget } from "./WidgetRegistry";
import type { ServiceLinkConfig, WidgetComponentProps } from "../types.js";
import { GRID_SIZE } from "../types.js";
import { useRemoteImage } from "@/lib/remote-image";

import { kit } from "@/components/kit-looks";
function getAccentColor(): string {
  return (
    getComputedStyle(document.documentElement)
      .getPropertyValue("--accent-brand")
      .trim() || "#f59145"
  );
}

function getFaviconUrl(url: string): string {
  try {
    const domain = new URL(url).hostname;
    return `https://www.google.com/s2/favicons?sz=64&domain_url=${encodeURIComponent(domain)}`;
  } catch {
    return "";
  }
}

function ServiceLinkWidget({
  widget,
  config,
  isReadOnly,
}: WidgetComponentProps<ServiceLinkConfig>) {
  const { url, description, accentColor, imageUrl, showImage = true } = config;
  const resolvedImageUrl = showImage
    ? imageUrl || (url ? getFaviconUrl(url) : null)
    : null;
  const mouseDownPosRef = useRef<{ x: number; y: number } | null>(null);
  const [imgFailed, setImgFailed] = useState(false);
  const imageSrc = useRemoteImage(resolvedImageUrl, "/plugins/homepage/image");

  useEffect(() => {
    setImgFailed(false);
  }, [resolvedImageUrl]);

  let displayLabel = widget.title;
  if (!displayLabel && url) {
    try {
      displayLabel = new URL(url).hostname;
    } catch {
      displayLabel = url;
    }
  }

  const accentBorder = accentColor || getAccentColor();
  const imgSize = 40;

  const content = (
    <div
      className={`group flex flex-col items-center justify-center gap-1 w-full h-full p-2 select-none relative overflow-hidden ${kit.lineTop}`}
      style={{ borderTopColor: `${accentBorder}80` }}
    >
      {imageSrc && !imgFailed ? (
        <img
          src={imageSrc}
          alt=""
          className="shrink-0 group-hover:scale-110 object-contain"
          style={{ width: imgSize, height: imgSize }}
          onError={() => setImgFailed(true)}
        />
      ) : showImage ? (
        <LinkExternalIcon
          className="shrink-0 text-accent"
          size={Math.round(imgSize * 0.75)}
        />
      ) : null}
      <span className="text-small font-strong text-fg text-center w-full truncate px-1">
        {displayLabel}
      </span>
      {description && (
        <span className="text-small text-fg-dim text-center w-full truncate px-1">
          {description}
        </span>
      )}
      {!isReadOnly && url && (
        <LinkExternalIcon
          size={12}
          className="absolute top-1 right-1 text-fg-dim group-hover:text-fg-dim"
        />
      )}
    </div>
  );

  if (isReadOnly || !url) return content;

  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="block w-full h-full no-underline"
      onMouseDown={(e) => {
        mouseDownPosRef.current = { x: e.clientX, y: e.clientY };
      }}
      onClick={(e) => {
        const start = mouseDownPosRef.current;
        if (
          start &&
          (Math.abs(e.clientX - start.x) > 4 ||
            Math.abs(e.clientY - start.y) > 4)
        ) {
          e.preventDefault();
        }
        mouseDownPosRef.current = null;
      }}
    >
      {content}
    </a>
  );
}

registerWidget<ServiceLinkConfig>({
  id: "service_link",
  name: "Service Link",
  description: "A clickable tile linking to a service URL",
  category: "links",
  icon: <LinkExternalIcon size={16} />,
  defaultConfig: { url: "", description: "", showImage: true },
  defaultSize: { w: GRID_SIZE * 8, h: GRID_SIZE * 6 },
  minSize: { w: GRID_SIZE * 2, h: GRID_SIZE * 2 },
  component: ServiceLinkWidget,
});
