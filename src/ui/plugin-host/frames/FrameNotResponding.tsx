import { kit } from "@/components/kit-looks";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/button";
import { pluginName } from "@/lib/plugin-i18n";
import { usePluginStore } from "@/registry/plugin-store";

/** Takes the place of a plugin page that never started. */
export function FrameNotResponding({
  pluginId,
  onReload,
}: {
  pluginId: string;
  onReload: () => void;
}) {
  const { t } = useTranslation();
  const summary = usePluginStore().records.get(pluginId)?.summary;
  const name = summary ? pluginName(t, summary) : pluginId;
  return (
    <div
      data-testid="frame-not-responding"
      data-plugin={pluginId}
      className={`absolute inset-0 flex flex-col items-center justify-center gap-2 ${kit.content} text-normal text-fg-dim`}
    >
      <span>{t("plugins.runtime.notResponding", { name })}</span>
      <Button variant="outline" size="sm" onClick={onReload}>
        {t("plugins.runtime.retry")}
      </Button>
    </div>
  );
}
