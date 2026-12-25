import { useId } from "react";
import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { Select } from "@/components/select";
import { Field } from "@/hosts/editor/fields";
import { requestManage } from "@/manage/manage-requests";
import { PROFILES_PAGE_ID } from "./types";
import { useProfiles } from "./use-profiles";

type PluginSettingsBag = Record<string, Record<string, unknown>>;

const PLUGIN_ID = "vault";

/**
 * The host editor's SSH certificate login: which profile signs the key. The
 * choice is the profileId host setting, saved with the rest of the host.
 */
export function VaultAuthEditor({
  form,
  setField,
}: {
  form: { pluginSettings?: unknown };
  setField: (key: string, value: unknown) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const { profiles, loading, failed, canUse } = useProfiles();

  const bag = (form.pluginSettings as PluginSettingsBag | undefined) ?? {};
  const raw = bag[PLUGIN_ID]?.profileId;
  const selected = raw == null || raw === "" ? "" : String(raw);
  const known = profiles.some((profile) => String(profile.id) === selected);

  const select = (value: string) => {
    setField("pluginSettings", {
      ...bag,
      [PLUGIN_ID]: {
        ...(bag[PLUGIN_ID] ?? {}),
        profileId: value ? Number(value) : null,
      },
    });
  };

  const options = [
    { value: "", label: t("editor.selectProfile") },
    ...profiles.map((profile) => ({
      value: String(profile.id),
      label: [
        profile.name,
        t(`profiles.providers.${profile.provider}`),
        ...(profile.shared ? [t("profiles.sharedBadge")] : []),
      ].join(" | "),
    })),
    // Another user's profile, or one that is gone, still shows as picked.
    ...(selected && !known && !loading
      ? [
          {
            value: selected,
            label: t("editor.unknownProfile", { id: selected }),
          },
        ]
      : []),
  ];

  return (
    <Field
      label={t("editor.profile")}
      settingKey="vault.profileId"
      htmlFor={id}
      error={failed ? t("profiles.loadFailed") : undefined}
    >
      <Select
        id={id}
        aria-label={t("editor.profile")}
        value={selected}
        onValueChange={select}
        options={options}
      />
      {canUse && (
        <div>
          <Button
            variant="ghost"
            size="sm"
            onClick={() =>
              requestManage({
                kind: "credential-page",
                pageId: PROFILES_PAGE_ID,
              })
            }
          >
            {t("profiles.manage")}
          </Button>
        </div>
      )}
    </Field>
  );
}
