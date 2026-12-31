import { SearchIcon } from "@/components/icons";
import { useTranslation } from "@/app-api";
import { useHost } from "@/app-api";
import { WidgetTitle } from "@/components/widget-title";
import type { FileManagerWidgetConfig } from "./homepage.js";
import type { SSHHost } from "../host-types";
import { FileManager } from "../FilesScreen";
import { type WidgetComponentProps } from "@/registry/homepage-widget";

export function FileManagerWidget({
  widget,
  config,
}: WidgetComponentProps<FileManagerWidgetConfig>) {
  const { t } = useTranslation();
  const host = useHost(config.hostId || undefined);

  if (!config.hostId) {
    return (
      <div className="flex flex-col items-center justify-center w-full h-full gap-2 text-fg-dim">
        <SearchIcon size={16} />
        <span className="text-small">{t("common.noHostConfigured")}</span>
      </div>
    );
  }

  if (!host) {
    return (
      <div className="flex items-center justify-center w-full h-full text-small text-fg-dim">
        {t("common.noHostConfigured")}
      </div>
    );
  }

  return (
    <div className="flex flex-col w-full h-full overflow-hidden">
      <WidgetTitle title={widget.title} icon={<SearchIcon size={12} />} />
      <div
        className="flex-1 overflow-hidden"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <FileManager initialHost={host as unknown as SSHHost} />
      </div>
    </div>
  );
}
