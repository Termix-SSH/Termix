import { DocsLink } from "@/components/docs-link";
import { useTranslation, type HostEditorSectionProps } from "@/app-api";
import { FakeSwitch, SectionCard, SettingRow } from "@/components/section-card";
import { ArrowSwitchIcon } from "@/components/icons";
import { useToolSwitchShown } from "@/hosts/editor/tool-switch-context";

type PluginSettingsForm = Record<string, Record<string, unknown>>;

/**
 * The host editor's Tunnels tab: the on/off switch for this host. The
 * tunnels themselves are set up in the Tunnels tab. The switch follows the
 * host defaults like any other host setting.
 */
export function HostTunnelsSection({
  form,
  updateForm,
}: HostEditorSectionProps) {
  const { t } = useTranslation();
  const switchShown = useToolSwitchShown("tunnels", "enableTunnel");
  const settings = ((form?.pluginSettings as PluginSettingsForm | undefined)
    ?.tunnels ?? {}) as Record<string, unknown>;

  const setEnabled = (value: boolean) =>
    updateForm((current) => {
      const all = (current.pluginSettings ?? {}) as PluginSettingsForm;
      return {
        ...current,
        pluginSettings: {
          ...all,
          tunnels: { ...(all.tunnels ?? {}), enableTunnel: value },
        },
      };
    });

  if (switchShown) return null;
  return (
    <SectionCard
      title={t("hosts.tunnelSettings")}
      icon={<ArrowSwitchIcon className="size-icon" />}
    >
      <div className="flex flex-col gap-4 py-3">
        {!switchShown && (
          <SettingRow
            label={t("hosts.enableTunneling")}
            description={
              <>
                {t("hosts.enableTunnelingDesc")}{" "}
                <DocsLink core="tunnelsGuide">{t("hosts.docsLink")}</DocsLink>
              </>
            }
          >
            <FakeSwitch
              checked={settings.enableTunnel === true}
              onChange={setEnabled}
            />
          </SettingRow>
        )}
        <p className="text-small text-fg-dim">{t("hosts.tunnelsMoved")}</p>
      </div>
    </SectionCard>
  );
}
