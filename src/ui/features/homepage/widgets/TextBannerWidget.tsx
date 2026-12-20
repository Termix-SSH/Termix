import { useTranslation } from "@/app-api";
import { TypographyIcon } from "@/components/icons";
import { registerWidget } from "./WidgetRegistry";
import type { TextBannerConfig, WidgetComponentProps } from "../types.js";
import { GRID_SIZE } from "../types.js";

const FONT_SIZE_MAP = {
  sm: "text-small",
  md: "text-normal",
  lg: "text-medium",
  xl: "text-title",
};

const FONT_WEIGHT_MAP = {
  normal: "font-normal",
  semibold: "font-strong",
  bold: "font-strong",
};

const TEXT_ALIGN_MAP = {
  left: "text-left",
  center: "text-center",
  right: "text-right",
};

function TextBannerWidget({ config }: WidgetComponentProps<TextBannerConfig>) {
  const { t } = useTranslation();
  const { text, fontSize, textAlign, fontWeight, backgroundColor } = config;

  return (
    <div
      className={`flex items-center w-full h-full px-3 py-2 overflow-hidden ${FONT_SIZE_MAP[fontSize]} ${FONT_WEIGHT_MAP[fontWeight]} ${TEXT_ALIGN_MAP[textAlign]}`}
      style={backgroundColor ? { background: backgroundColor } : undefined}
    >
      <span className="whitespace-pre-wrap break-words w-full text-fg">
        {text || t("homepage.bannerTextPlaceholder")}
      </span>
    </div>
  );
}

registerWidget<TextBannerConfig>({
  id: "text_banner",
  name: "Text Banner",
  description: "A styled text label for sections and headings",
  category: "info",
  icon: <TypographyIcon size={16} />,
  defaultConfig: {
    text: "",
    fontSize: "lg",
    textAlign: "center",
    fontWeight: "semibold",
  },
  defaultSize: { w: GRID_SIZE * 14, h: GRID_SIZE * 3 },
  minSize: { w: GRID_SIZE * 3, h: GRID_SIZE * 2 },
  component: TextBannerWidget,
});
