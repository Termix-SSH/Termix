import { useTranslation } from "@/app-api";
import { accentMark } from "./accent-mark";
import { FileDirectoryIcon } from "@/components/icons";
import { registerWidget } from "./WidgetRegistry";
import type { FolderConfig, WidgetComponentProps } from "../types.js";
import { GRID_SIZE } from "../types.js";
import { tokenColor } from "@/theme/token-color";

function FolderWidget({ widget, config }: WidgetComponentProps<FolderConfig>) {
  const { t } = useTranslation();
  const accentColor = config.color || tokenColor("accent");

  return (
    <div
      className="w-full h-full flex flex-col"
      style={accentMark(accentColor)}
    >
      <div className="flex items-center gap-1 px-2 py-1 select-none">
        <FileDirectoryIcon size={16} fill={accentColor} className="shrink-0" />
        <span className="text-small font-strong text-fg truncate">
          {widget.title || t("homepage.widgets.folder.name")}
        </span>
      </div>
    </div>
  );
}

registerWidget<FolderConfig>({
  id: "folder",
  name: "Folder",
  description: "A heading for a group of widgets",
  category: "links",
  icon: <FileDirectoryIcon size={16} />,
  defaultConfig: { isExpanded: true },
  defaultSize: { w: GRID_SIZE * 40, h: 36 },
  minSize: { w: GRID_SIZE * 2, h: 36 },
  component: FolderWidget as unknown as React.ComponentType<
    WidgetComponentProps<FolderConfig>
  >,
});
