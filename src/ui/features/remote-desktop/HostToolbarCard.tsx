import { Button, IconButton } from "@/components/button";
import { ArrowDownIcon, ArrowUpIcon, HistoryIcon } from "@/components/icons";
import { List, ListRow } from "@/components/list";
import { FakeSwitch, SectionCard, SettingRow } from "@/components/section-card";
import {
  HostDefaultBadge,
  DefaultsOnly as HostDefaultField,
} from "@/components/host-default-badge";
import { Select } from "@/components/select";
import { useTranslation } from "@/app-api";
import type { RemoteDesktopForm, RemoteFormSetField } from "./remote-form";
import { useToolbarItems } from "./toolbar-items";
import { DEFAULT_TOOLBAR_SETTINGS } from "./toolbar-settings";
import { arrangeButtons, type ButtonLayout } from "@/lib/button-layout";

/** The host editor's toolbar card: whether it shows, where, and which buttons. */
export function HostToolbarCard({
  form,
  setField,
  buttons = true,
}: {
  form: RemoteDesktopForm;
  setField: RemoteFormSetField;
  /** False for a session whose bar only has full screen and disconnect. */
  buttons?: boolean;
}) {
  const { t } = useTranslation();
  const catalog = useToolbarItems();
  const layout = form.toolbarButtons;
  const ordered = arrangeButtons(catalog, layout);
  const hidden = new Set(layout.hidden);

  const writeButtons = (next: ButtonLayout) => setField("toolbarButtons", next);
  const move = (index: number, offset: number) => {
    const ids = ordered.map((item) => item.id);
    const target = index + offset;
    if (target < 0 || target >= ids.length) return;
    [ids[index], ids[target]] = [ids[target], ids[index]];
    writeButtons({ ...layout, order: ids });
  };
  const toggle = (id: string, visible: boolean) =>
    writeButtons({
      ...layout,
      hidden: visible
        ? layout.hidden.filter((entry) => entry !== id)
        : [...layout.hidden, id],
    });

  return (
    <SectionCard title={t("hosts.guac.toolbar")} icon={null}>
      <SettingRow
        label={t("settings.host.enableToolbar.label")}
        description={t("settings.host.enableToolbar.description")}
        defaultKey="enableToolbar"
      >
        <FakeSwitch
          checked={form.enableToolbar}
          onChange={(value) => setField("enableToolbar", value)}
        />
      </SettingRow>
      {form.enableToolbar && (
        <>
          <SettingRow
            label={t("settings.host.toolbarPosition.label")}
            description={t("settings.host.toolbarPosition.description")}
            defaultKey="toolbarPosition"
          >
            <Select
              value={form.toolbarPosition}
              onChange={(event) =>
                setField(
                  "toolbarPosition",
                  event.target.value === "bottom" ? "bottom" : "top",
                )
              }
            >
              <option value="top">
                {t("settings.host.toolbarPosition.top")}
              </option>
              <option value="bottom">
                {t("settings.host.toolbarPosition.bottom")}
              </option>
            </Select>
          </SettingRow>
          {buttons && (
            <>
              <SettingRow
                label={t("settings.host.toolbarLabels.label")}
                description={t("settings.host.toolbarLabels.description")}
                defaultKey="toolbarLabels"
              >
                <Select
                  value={form.toolbarLabels}
                  onChange={(event) =>
                    setField(
                      "toolbarLabels",
                      event.target.value === "icons" ? "icons" : "labeled",
                    )
                  }
                >
                  <option value="labeled">
                    {t("settings.host.toolbarLabels.labeled")}
                  </option>
                  <option value="icons">
                    {t("settings.host.toolbarLabels.icons")}
                  </option>
                </Select>
              </SettingRow>
              <HostDefaultField settingKey="toolbarButtons">
                <div className="flex flex-col gap-2">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 flex-col gap-1">
                      <span className="flex min-h-control items-center gap-2 text-normal text-fg">
                        {t("settings.host.toolbarButtons.label")}
                        <HostDefaultBadge settingKey="toolbarButtons" />
                      </span>
                      <span className="text-small text-fg-dim">
                        {t("settings.host.toolbarButtons.description")}
                      </span>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={
                        layout.order.length === 0 &&
                        layout.hidden.join() ===
                          DEFAULT_TOOLBAR_SETTINGS.buttons.hidden.join()
                      }
                      onClick={() =>
                        writeButtons({
                          order: [],
                          hidden: [...DEFAULT_TOOLBAR_SETTINGS.buttons.hidden],
                        })
                      }
                    >
                      <HistoryIcon />
                      {t("settings.host.toolbarButtons.reset")}
                    </Button>
                  </div>
                  <List fill>
                    {ordered.map((item, index) => {
                      const Icon = item.icon;
                      const visible = !hidden.has(item.id);
                      return (
                        <ListRow
                          key={item.id}
                          dimmed={!visible}
                          icon={Icon ? <Icon /> : undefined}
                          title={t(item.titleKey)}
                          meta={item.hintKey ? t(item.hintKey) : undefined}
                          leading={
                            <span className="flex shrink-0">
                              <IconButton
                                label={t("settings.host.toolbarButtons.moveUp")}
                                disabled={index === 0}
                                onClick={() => move(index, -1)}
                              >
                                <ArrowUpIcon />
                              </IconButton>
                              <IconButton
                                label={t(
                                  "settings.host.toolbarButtons.moveDown",
                                )}
                                disabled={index === ordered.length - 1}
                                onClick={() => move(index, 1)}
                              >
                                <ArrowDownIcon />
                              </IconButton>
                            </span>
                          }
                          trailing={
                            <FakeSwitch
                              aria-label={t(item.titleKey)}
                              checked={visible}
                              onChange={(value) => toggle(item.id, value)}
                            />
                          }
                        />
                      );
                    })}
                  </List>
                </div>
              </HostDefaultField>
            </>
          )}
        </>
      )}
    </SectionCard>
  );
}
