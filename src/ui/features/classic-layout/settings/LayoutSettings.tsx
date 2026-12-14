import { Pane } from "@/components/pane";
import { useMemo } from "react";
import { SectionCard, SettingRow, FakeSwitch } from "@/components/section-card";
import { ToolbarSelect } from "@/components/panel-layout";
import { Button } from "@/components/button";
import { useTranslation } from "@/app-api";
import { listHostActions } from "@/sidebar/host-contributions";
import { useTabTypes } from "@/shell/tab-registry";
import { resetLayout, setLayout, useLayout } from "@/shell/layout/use-layout";
import type { LayoutSettings as Layout } from "@/shell/layout/layout-settings";

const SHOW_KEYS = [
  "pinnedPages",
  "openInTree",
  "bottomBar",
  "osLogos",
  "pluginBadges",
  "hostMenuButton",
] as const satisfies readonly (keyof Layout)[];

/** Settings > Layout: where things sit in the window. Saved per user. */
export function LayoutSettings() {
  const { t } = useTranslation();
  const layout = useLayout();
  const tabTypes = useTabTypes();

  // Tools a host can open, for the first tool a host click opens.
  const tools = useMemo(() => {
    const seen = new Set<string>();
    const out: { value: string; label: string }[] = [
      { value: "", label: t("frame.layout.firstToolDefault") },
    ];
    for (const action of listHostActions()) {
      const id = action.tabType;
      if (!id || seen.has(id)) continue;
      seen.add(id);
      out.push({ value: id, label: t(action.titleKey) });
    }
    return out;
    // Tab types change when plugins load, and so do the host actions.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t, tabTypes]);

  return (
    <>
      <Pane className="flex items-center gap-3 px-3 py-2">
        <p className="flex-1 text-small text-fg-dim">
          {t("frame.layout.intro")}
        </p>
        <Button
          variant="outline"
          size="sm"
          data-testid="layout-reset"
          onClick={() => resetLayout()}
        >
          {t("frame.layout.reset")}
        </Button>
      </Pane>

      <SectionCard title={t("frame.layout.placement")} icon={null}>
        <SettingRow
          label={t("frame.layout.tabBar")}
          description={t("frame.layout.tabBarDesc")}
        >
          <FakeSwitch
            checked={layout.tabBar}
            onChange={(value) => setLayout({ tabBar: value })}
          />
        </SettingRow>
        <SettingRow
          label={t("frame.layout.toolRow")}
          description={t("frame.layout.toolRowDesc")}
        >
          <ToolbarSelect
            label={t("frame.layout.toolRow")}
            value={layout.toolRow}
            onChange={(value) => setLayout({ toolRow: value })}
            options={[
              { value: "top", label: t("frame.layout.toolRowTop") },
              { value: "left", label: t("frame.layout.toolRowLeft") },
            ]}
          />
        </SettingRow>
        <SettingRow
          label={t("frame.layout.sidebarSide")}
          description={t("frame.layout.sidebarSideDesc")}
        >
          <ToolbarSelect
            label={t("frame.layout.sidebarSide")}
            value={layout.sidebarSide}
            onChange={(value) => setLayout({ sidebarSide: value })}
            options={[
              { value: "left", label: t("frame.layout.left") },
              { value: "right", label: t("frame.layout.right") },
            ]}
          />
        </SettingRow>
        <SettingRow
          label={t("frame.layout.pageList")}
          description={t("frame.layout.pageListDesc")}
        >
          <ToolbarSelect
            label={t("frame.layout.pageList")}
            value={layout.pageList}
            onChange={(value) => setLayout({ pageList: value })}
            options={[
              { value: "list", label: t("frame.layout.pageListList") },
              { value: "button", label: t("frame.layout.pageListButton") },
            ]}
          />
        </SettingRow>
        <SettingRow
          label={t("frame.layout.firstTool")}
          description={t("frame.layout.firstToolDesc")}
        >
          <ToolbarSelect
            label={t("frame.layout.firstTool")}
            value={layout.firstTool}
            onChange={(value) => setLayout({ firstTool: value })}
            options={tools}
          />
        </SettingRow>
      </SectionCard>

      <SectionCard title={t("frame.layout.show")} icon={null}>
        {SHOW_KEYS.map((key) => (
          <SettingRow
            key={key}
            label={t(`frame.layout.${key}`)}
            description={t(`frame.layout.${key}Desc`)}
          >
            <FakeSwitch
              checked={layout[key]}
              onChange={(value) => setLayout({ [key]: value })}
            />
          </SettingRow>
        ))}
      </SectionCard>
      <p className="px-3 py-2 text-small text-fg-dim">
        {t("frame.layout.phoneNote")}
      </p>
    </>
  );
}
