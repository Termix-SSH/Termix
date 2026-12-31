import { useTranslation } from "react-i18next";
import type { PluginSummary } from "@/api/plugins-api";
import { FeatureFields } from "@/settings/FeatureFields";
import { Muted, PlaceBody } from "@/settings/parts";
import { useSettings } from "@/settings/context";

/** One installed plugin's own settings, as its own page. */
export function PluginPlace({ plugin }: { plugin: PluginSummary }) {
  const { t } = useTranslation();
  const { isAdmin } = useSettings();
  const settings = plugin.contributes?.settings;
  const user = settings?.user?.length ? settings.user : null;
  const admin = isAdmin && settings?.admin?.length ? settings.admin : null;
  return (
    <PlaceBody>
      {user && (
        <FeatureFields
          plugin={plugin}
          scope="user"
          title={admin ? t("settings.plugin.forYou") : undefined}
        />
      )}
      {admin && (
        <FeatureFields
          plugin={plugin}
          scope="admin"
          title={t("settings.plugin.forEveryone")}
        />
      )}
      {!user && !admin && <Muted>{t("settings.nothingHere")}</Muted>}
    </PlaceBody>
  );
}
