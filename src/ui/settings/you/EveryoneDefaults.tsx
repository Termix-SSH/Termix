import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/button";
import { Checkbox } from "@/components/checkbox";
import { Switch } from "@/components/switch";
import { FormActions } from "@/components/form-row";
import { Segmented, ToolbarSelect } from "@/components/panel-layout";
import { getRoles } from "@/api/rbac-api";
import { roleLabel } from "@/lib/role-label";
import { useRailItems } from "@/sidebar/rail-items";
import {
  useInterfaceDefaults,
  type InterfaceDefaults,
  type InterfacePreset,
  type InterfaceTemplate,
} from "@/shell/interface-defaults";
import { isPage } from "@/shell/frame/pages";
import { Block, Muted, PlaceLoading, SettingRow } from "../parts";

const EVERYONE = "";
/** A select can't hold an empty value, and no role is named like this. */
const ALL = "*";

/** Admins: what new people see first, for everyone and for each role. */
export function EveryoneDefaults() {
  const { t } = useTranslation();
  const { defaults, loaded, save } = useInterfaceDefaults();
  const railItems = useRailItems();
  const [roles, setRoles] = React.useState<{ name: string; label: string }[]>(
    [],
  );
  const [draft, setDraft] = React.useState<InterfaceDefaults | null>(null);
  const [scope, setScope] = React.useState(EVERYONE);
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    getRoles()
      .then(({ roles: list }) =>
        setRoles(
          (list ?? []).map((role) => ({
            name: role.name,
            label: roleLabel(t, role.displayName || role.name),
          })),
        ),
      )
      .catch(() => setRoles([]));
  }, [t]);

  React.useEffect(() => {
    if (loaded && !draft) setDraft(defaults ?? { everyone: null, roles: {} });
  }, [loaded, defaults, draft]);

  const pages = React.useMemo(
    () =>
      railItems
        .filter(
          (item) => item.pluginId && !item.alwaysVisible && isPage(item.id),
        )
        .map((item) => ({ id: item.id, label: t(item.labelKey) }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    [railItems, t],
  );

  const body = () => {
    if (!draft) return <PlaceLoading />;
    const base: InterfaceTemplate = {
      preset: "balanced",
      pins: railItems
        .filter((item) => item.pluginId && item.simplePreset && isPage(item.id))
        .map((item) => item.id),
      locked: false,
    };
    const own =
      scope === EVERYONE ? draft.everyone : (draft.roles[scope] ?? null);
    const current = own ?? draft.everyone ?? base;
    const dirty = JSON.stringify(draft) !== JSON.stringify(defaults);
    const update = (patch: Partial<InterfaceTemplate>) => {
      const next = { ...current, ...patch };
      setDraft((prev) =>
        prev
          ? scope === EVERYONE
            ? { ...prev, everyone: next }
            : { ...prev, roles: { ...prev.roles, [scope]: next } }
          : prev,
      );
    };
    const onSave = async () => {
      setSaving(true);
      try {
        setDraft(await save(draft));
        toast.success(t("settings.interfaceDefaults.saved"));
      } catch {
        toast.error(t("settings.interfaceDefaults.saveFailed"));
      } finally {
        setSaving(false);
      }
    };

    return (
      <>
        <SettingRow
          id="layout.everyoneDefaults"
          label={t("settings.interfaceDefaults.setFor")}
          hint={
            scope !== EVERYONE && !own
              ? t("settings.interfaceDefaults.inherits")
              : undefined
          }
        >
          <div className="flex flex-wrap items-center gap-2">
            <ToolbarSelect
              value={scope || ALL}
              label={t("settings.interfaceDefaults.setFor")}
              onChange={(next) => setScope(next === ALL ? EVERYONE : next)}
              options={[
                {
                  value: ALL,
                  label: t("settings.interfaceDefaults.everyone"),
                },
                ...roles.map((role) => ({
                  value: role.name,
                  label: role.label,
                })),
              ]}
            />
            {scope !== EVERYONE && own && (
              <Button
                variant="link"
                onClick={() =>
                  setDraft((prev) => {
                    if (!prev) return prev;
                    const next = { ...prev.roles };
                    delete next[scope];
                    return { ...prev, roles: next };
                  })
                }
              >
                {t("settings.interfaceDefaults.useEveryone")}
              </Button>
            )}
          </div>
        </SettingRow>
        <SettingRow
          id="layout.everyonePreset"
          label={t("settings.interfaceDefaults.look")}
          hint={t("settings.interfaceDefaults.lookHint")}
        >
          <Segmented<InterfacePreset>
            value={current.preset}
            onChange={(preset) => update({ preset })}
            options={[
              {
                value: "simple",
                label: t("settings.interfaceDefaults.simple"),
              },
              {
                value: "balanced",
                label: t("settings.interfaceDefaults.balanced"),
              },
              {
                value: "advanced",
                label: t("settings.interfaceDefaults.advanced"),
              },
            ]}
          />
        </SettingRow>
        <SettingRow
          id="layout.everyoneLock"
          label={t("settings.interfaceDefaults.lock")}
          hint={t("settings.interfaceDefaults.lockHint")}
        >
          <Switch
            checked={current.locked}
            onCheckedChange={(locked) => update({ locked })}
          />
        </SettingRow>
        <SettingRow
          id="layout.everyonePages"
          label={t("settings.interfaceDefaults.apps")}
          hint={
            current.preset === "advanced"
              ? t("settings.interfaceDefaults.appsAdvanced")
              : t("settings.interfaceDefaults.appsHint")
          }
          wide
        >
          {pages.length ? (
            <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2 lg:grid-cols-3">
              {pages.map((page) => (
                <label
                  key={page.id}
                  className="flex h-row min-w-0 items-center gap-2 text-normal text-fg"
                >
                  <Checkbox
                    checked={current.pins.includes(page.id)}
                    disabled={current.preset === "advanced"}
                    onCheckedChange={(on) =>
                      update({
                        pins: on
                          ? [...current.pins, page.id]
                          : current.pins.filter((pin) => pin !== page.id),
                      })
                    }
                  />
                  <span className="truncate">{page.label}</span>
                </label>
              ))}
            </div>
          ) : (
            <Muted>{t("settings.nothingHere")}</Muted>
          )}
        </SettingRow>
        <FormActions>
          <Button
            variant="primary"
            disabled={saving || !dirty}
            onClick={() => void onSave()}
          >
            {t("common.save")}
          </Button>
        </FormActions>
      </>
    );
  };

  return (
    <Block
      title={t("settings.interfaceDefaults.title")}
      description={t("settings.interfaceDefaults.intro")}
    >
      {body()}
    </Block>
  );
}
