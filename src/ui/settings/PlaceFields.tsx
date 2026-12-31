import { useTranslation } from "react-i18next";
import { useInstalledPlugins } from "@/hooks/use-installed-plugins";
import { pluginName } from "@/lib/plugin-i18n";
import { Block, Muted, PlaceLoading } from "./parts";
import { FeatureFields, type ExtraRows } from "./FeatureFields";
import { getPlace } from "./places";
import { useSettings } from "./context";

/** The feature settings a place shows, each feature as its own block. */
export function PlaceFields({
  place,
  standalone = false,
  extras = {},
}: {
  place: string;
  standalone?: boolean;
  /** Core rows drawn inside a feature's block, by its heading key. */
  extras?: Record<string, ExtraRows>;
}) {
  const { t } = useTranslation();
  const { viewer } = useSettings();
  const plugins = useInstalledPlugins();
  const def = getPlace(place);
  if (
    standalone &&
    !def?.fields?.some((field) =>
      plugins.some((plugin) => plugin.id === field.feature),
    )
  ) {
    return (
      <Block title={t(`settings.place.${place}`)}>
        {plugins.length ? (
          <Muted>{t("settings.nothingHere")}</Muted>
        ) : (
          <PlaceLoading />
        )}
      </Block>
    );
  }
  return (
    <>
      {(def?.fields ?? []).map((fields) => {
        if (fields.scope === "admin" && !viewer.isAdmin) return null;
        const plugin = plugins.find((entry) => entry.id === fields.feature);
        if (!plugin) return null;
        return (
          <FeatureFields
            key={`${fields.feature}:${fields.scope}:${fields.headingKey ?? ""}`}
            plugin={plugin}
            scope={fields.scope}
            advanced={fields.advanced}
            only={fields.only}
            extra={fields.headingKey ? extras[fields.headingKey] : undefined}
            help={fields.docs}
            title={
              fields.headingKey
                ? t(fields.headingKey)
                : def?.fields?.length === 1
                  ? t(`settings.place.${place}`)
                  : pluginName(t, plugin)
            }
          />
        );
      })}
    </>
  );
}
