import * as React from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/button";
import { Switch } from "@/components/switch";
import { ToolbarSelect } from "@/components/panel-layout";
import { listHostActions } from "@/sidebar/host-contributions";
import { useTabTypes } from "@/shell/tab-registry";
import { resetLayout, setLayout, useLayout } from "@/shell/layout/use-layout";
import { InterfacePresetSettings } from "./InterfacePresetSettings";
import { PagePins } from "./PagePins";
import { EveryoneDefaults } from "./EveryoneDefaults";
import {
  TAB_TITLE_WIDTHS,
  saveTabTitleWidth,
  useTabTitleWidth,
} from "@/features/classic-layout/shell/tab-title-width";
import { Advanced, Block, Muted, PlaceBody, SettingRow } from "../parts";
import { savePrefs, useSettings } from "../context";

function useLocalSwitch(key: string, event?: string) {
  const [on, setOn] = React.useState(
    () => localStorage.getItem(key) === "true",
  );
  const set = (next: boolean) => {
    setOn(next);
    localStorage.setItem(key, String(next));
    if (event) window.dispatchEvent(new Event(event));
  };
  return [on, set] as const;
}

/** Settings > Layout: where things sit in the window, tabs and host rows. */
export default function LayoutPlace() {
  const { t } = useTranslation();
  const { isAdmin, userPrefs, onPrefsChange } = useSettings();
  const layout = useLayout();
  const tabTypes = useTabTypes();
  const cloud = userPrefs?.storageMode === "cloud";
  const [confirmClose, setConfirmClose] = useLocalSwitch("confirmTabClose");
  const [tabNumbers, setTabNumbers] = useLocalSwitch(
    "showTabNumbers",
    "showTabNumbersChanged",
  );
  const titleWidth = useTabTitleWidth();
  const profileKey = (key: string) =>
    `features.classic-layout.newUi.sidebar.userProfile.${key}`;

  const tools = React.useMemo(() => {
    const seen = new Set<string>();
    const out = [{ value: "", label: t("frame.layout.firstToolDefault") }];
    for (const action of listHostActions()) {
      const id = action.tabType;
      if (!id || seen.has(id)) continue;
      seen.add(id);
      out.push({ value: id, label: t(action.titleKey) });
    }
    return out;
    // Host actions change when plugins load, and so do the tab types.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t, tabTypes]);

  const layoutSwitch = (
    key:
      | "tabBar"
      | "pinnedPages"
      | "openInTree"
      | "bottomBar"
      | "osLogos"
      | "pluginBadges"
      | "hostMenuButton",
  ) => (
    <SettingRow
      id={`layout.${key}`}
      label={t(`frame.layout.${key}`)}
      hint={t(`frame.layout.${key}Desc`)}
    >
      <Switch
        checked={layout[key]}
        onCheckedChange={(on) => setLayout({ [key]: on })}
      />
    </SettingRow>
  );

  return (
    <PlaceBody>
      <Block
        title={t("settings.layout.window")}
        description={t("frame.layout.intro")}
        actions={
          <Button variant="ghost" onClick={() => resetLayout()}>
            {t("frame.layout.reset")}
          </Button>
        }
      >
        {layoutSwitch("tabBar")}
        <SettingRow
          id="layout.toolRow"
          label={t("frame.layout.toolRow")}
          hint={t("frame.layout.toolRowDesc")}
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
          id="layout.sidebarSide"
          label={t("frame.layout.sidebarSide")}
          hint={t("frame.layout.sidebarSideDesc")}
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
          id="layout.pageList"
          label={t("frame.layout.pageList")}
          hint={t("frame.layout.pageListDesc")}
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
        {layoutSwitch("pinnedPages")}
        {layoutSwitch("bottomBar")}
        <Advanced>
          <PagePins />
          <InterfacePresetSettings
            onRunSetupAgain={() =>
              window.dispatchEvent(new Event("termix:open-onboarding"))
            }
          />
          {layoutSwitch("osLogos")}
          {layoutSwitch("pluginBadges")}
          {layoutSwitch("hostMenuButton")}
        </Advanced>
        <Muted>{t("frame.layout.phoneNote")}</Muted>
      </Block>
      <Block title={t("settings.layout.tabs")}>
        <SettingRow
          id="layout.firstPage"
          label={t("settings.layout.firstPage")}
          hint={t("settings.layout.firstPageHint")}
        >
          <ToolbarSelect
            label={t("settings.layout.firstPage")}
            value={userPrefs?.reopenTabsOnLogin ? "last" : "dashboard"}
            onChange={(value) => {
              const reopen = value === "last";
              onPrefsChange?.({ reopenTabsOnLogin: reopen });
              savePrefs({ reopenTabsOnLogin: reopen });
            }}
            options={[
              {
                value: "dashboard",
                label: t("settings.layout.firstDashboard"),
              },
              { value: "last", label: t("settings.layout.firstLastTabs") },
            ]}
          />
        </SettingRow>
        <SettingRow
          id="layout.firstTool"
          label={t("frame.layout.firstTool")}
          hint={t("frame.layout.firstToolDesc")}
        >
          <ToolbarSelect
            label={t("frame.layout.firstTool")}
            value={layout.firstTool || "default"}
            onChange={(value) =>
              setLayout({ firstTool: value === "default" ? "" : value })
            }
            options={tools.map((tool) => ({
              value: tool.value || "default",
              label: tool.label,
            }))}
          />
        </SettingRow>
        <Advanced>
          {layoutSwitch("openInTree")}
          <SettingRow
            id="layout.confirmTabClose"
            label={t("settings.layout.confirmTabClose")}
            hint={t("settings.layout.confirmTabCloseHint")}
          >
            <Switch
              checked={confirmClose}
              onCheckedChange={(on) => {
                setConfirmClose(on);
                if (cloud) savePrefs({ confirmTabClose: on });
              }}
            />
          </SettingRow>
          <SettingRow
            id="layout.showTabNumbers"
            label={t("settings.layout.showTabNumbers")}
            hint={t("settings.layout.showTabNumbersHint")}
          >
            <Switch checked={tabNumbers} onCheckedChange={setTabNumbers} />
          </SettingRow>
          <SettingRow
            id="layout.tabTitleWidth"
            label={t(profileKey("tabTitleWidth"))}
            hint={t(profileKey("tabTitleWidthDesc"))}
          >
            <ToolbarSelect
              label={t(profileKey("tabTitleWidth"))}
              value={titleWidth}
              onChange={saveTabTitleWidth}
              options={TAB_TITLE_WIDTHS.map((width) => ({
                value: width,
                label: t(profileKey(`tabTitleWidth_${width}`)),
              }))}
            />
          </SettingRow>
        </Advanced>
      </Block>
      {isAdmin && <EveryoneDefaults />}
    </PlaceBody>
  );
}
