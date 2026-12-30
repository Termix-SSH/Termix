import { WidgetLink } from "./widget-link";
import { useEffect, useState } from "react";
import { ImageIcon } from "@/components/icons";
import { useTranslation } from "@/app-api";
import { registerWidget } from "./WidgetRegistry";
import type { ImageWidgetConfig, WidgetComponentProps } from "../types.js";
import { GRID_SIZE } from "../types.js";
import { WidgetTitle } from "@/components/widget-title";
import { useRemoteImage } from "@/lib/remote-image";

const FIT_MAP = {
  contain: "object-contain",
  cover: "object-cover",
  fill: "object-fill",
};

function ImageWidget({
  widget,
  config,
  isReadOnly,
}: WidgetComponentProps<ImageWidgetConfig>) {
  const { t } = useTranslation();
  const { imageUrl, fit, alt, linkUrl } = config;
  const [failed, setFailed] = useState(false);
  const src = useRemoteImage(imageUrl, "/plugins/homepage/image");
  // A new address gets its own try.
  useEffect(() => setFailed(false), [imageUrl]);

  const titleBar = widget.title ? (
    <WidgetTitle title={widget.title} icon={<ImageIcon size={12} />} />
  ) : null;

  return (
    <WidgetLink url={linkUrl} off={isReadOnly} className="block w-full h-full">
      <div className="flex flex-col w-full h-full overflow-hidden">
        {titleBar}
        <div className="flex-1 flex items-center justify-center overflow-hidden">
          {src && !failed ? (
            <img
              src={src}
              alt={alt ?? ""}
              className={`w-full h-full ${FIT_MAP[fit]}`}
              onError={() => setFailed(true)}
            />
          ) : (
            <div className="flex flex-col items-center gap-1 text-fg-dim">
              <ImageIcon size={24} />
              {/* Nothing is said while the picture is still loading */}
              {(!imageUrl || failed || src === null) && (
                <span className="text-small text-center px-1">
                  {t(imageUrl ? "homepage.imageFailed" : "homepage.noImage")}
                </span>
              )}
            </div>
          )}
        </div>
      </div>
    </WidgetLink>
  );
}

registerWidget<ImageWidgetConfig>({
  id: "image_widget",
  name: "Image",
  description: "Display any image from a URL",
  category: "info",
  icon: <ImageIcon size={16} />,
  defaultConfig: { imageUrl: "", fit: "contain" },
  defaultSize: { w: GRID_SIZE * 10, h: GRID_SIZE * 8 },
  minSize: { w: GRID_SIZE * 2, h: GRID_SIZE * 2 },
  component: ImageWidget,
});
