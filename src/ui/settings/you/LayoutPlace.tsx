import { mirrored } from "@/i18n/direction";
import * as React from "react";
import { useTranslation } from "react-i18next";
import { Button, ButtonGroup } from "@/components/button";
import { FormRow } from "@/components/form-row";
import { LayoutPreview } from "@/components/layout-preview";
import { Switch } from "@/components/switch";
import { ToolbarSelect } from "@/components/panel-layout";
import { listHostActions } from "@/registry/host-contributions";
import { useExtensions } from "@/registry/extension-registry";
import { useTabTypes } from "@/registry/tab-registry";
import { resetLayout, setLayout, useLayout } from "@/shell/layout/use-layout";
import { InterfacePresetSettings } from "./InterfacePresetSettings";
import { PagePins } from "./PagePins";
import { usePages } from "@/shell/frame/pages";
import { EveryoneDefaults } from "./EveryoneDefaults";
import {
  TAB_TITLE_WIDTHS,
  saveTabTitleWidth,
  useTabTitleWidth,
} from "@/shell/tab-bar/tab-title-width";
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

interface StartChoice {
  value: string;
  label: string;
}

/** More places to open to, like a saved workspace. */
function useStartChoices(): StartChoice[] {
  const sources = useExtensions("layout.startPages");
  const [choices, setChoices] = React.useState<StartChoice[]>([]);
  React.useEffect(() => {
    let cancelled = false;
    const loads = sources.map(({ load }) =>
      (load as () => Promise<StartChoice[]>)().catch(() => []),
    );
    void Promise.all(loads).then((lists) => {
      if (!cancelled) setChoices(lists.flat());
    });
    return () => {
      cancelled = true;
    };
  }, [sources]);
  return choices;
}

/** Settings > Layout: where things sit in the window, tabs and host rows. */
export default function LayoutPlace() {
  const { t } = useTranslation();
  const { isAdmin, userPrefs, onPrefsChange } = useSettings();
  const layout = useLayout();
  const tabTypes = useTabTypes();
  const pages = usePages();
  const startPages = [
    ...pages.map((page) => ({ value: page.id, label: page.label })),
    ...useStartChoices(),
  ];
  const openTo = userPrefs?.reopenTabsOnLogin
    ? "last"
    : startPages.some(({ value }) => value === layout.startPage)
      ? layout.startPage
      : "dashboard";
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
    // eslint-disable-next-line react-hooks/exhaustive-deps -- host actions change when plugins load, and so do tab types
  }, [t, tabTypes]);

  const layoutSwitch = (
    key:
      | "openInTree"
      | "osLogos"
      | "pluginBadges"
      | "hostMenuButton"
      | "tabRefreshButton"
      | "tabCloseButton",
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
        <FormRow label={t("frame.layout.preview")}>
          <LayoutPreview
            layout={layout}
            label={t("frame.layout.previewLabel", {
              sidebar: t(`frame.layout.${mirrored(layout.sidebarSide)}`),
              tabBar: t(`frame.layout.tabBar_${layout.tabBar}`),
              tools: t(`frame.layout.toolRow_${mirrored(layout.toolRow)}`),
              bottomBar: t(`frame.layout.bottomBar_${layout.bottomBar}`),
            })}
          />
        </FormRow>
        <SettingRow
          id="layout.sidebarSide"
          label={t("frame.layout.sidebarSide")}
          hint={t("frame.layout.sidebarSideDesc")}
        >
          <ButtonGroup
            label={t("frame.layout.sidebarSide")}
            value={layout.sidebarSide}
            onChange={(value) => setLayout({ sidebarSide: value })}
            items={(["left", "right"] as const).map((value) => ({
              value,
              // "left" is the start side, so it is named as it looks.
              label: t(`frame.layout.${mirrored(value)}`),
            }))}
          />
        </SettingRow>
        <SettingRow
          id="layout.tabBar"
          label={t("frame.layout.tabBar")}
          hint={t("frame.layout.tabBarDesc")}
        >
          <ButtonGroup
            label={t("frame.layout.tabBar")}
            value={layout.tabBar}
            onChange={(value) => setLayout({ tabBar: value })}
            items={(["off", "top", "bottom"] as const).map((value) => ({
              value,
              label: t(`frame.layout.tabBar_${value}`),
            }))}
          />
        </SettingRow>
        <SettingRow
          id="layout.toolRow"
          label={t("frame.layout.toolRow")}
          hint={t("frame.layout.toolRowDesc")}
        >
          <ButtonGroup
            label={t("frame.layout.toolRow")}
            value={layout.toolRow}
            onChange={(value) => setLayout({ toolRow: value })}
            items={(["top", "left"] as const).map((value) => ({
              value,
              label: t(`frame.layout.toolRow_${mirrored(value)}`),
            }))}
          />
        </SettingRow>
        <SettingRow
          id="layout.bottomBar"
          label={t("frame.layout.bottomBar")}
          hint={t("frame.layout.bottomBarDesc")}
        >
          <ButtonGroup
            label={t("frame.layout.bottomBar")}
            value={layout.bottomBar}
            onChange={(value) => setLayout({ bottomBar: value })}
            items={(["always", "busy", "off"] as const).map((value) => ({
              value,
              label: t(`frame.layout.bottomBar_${value}`),
            }))}
          />
        </SettingRow>
        <Muted>{t("frame.layout.phoneNote")}</Muted>
        <Advanced>
          <PagePins />
          <InterfacePresetSettings />
          {layoutSwitch("osLogos")}
          {layoutSwitch("pluginBadges")}
          {layoutSwitch("hostMenuButton")}
        </Advanced>
      </Block>
      <Block title={t("settings.layout.tabs")}>
        <SettingRow
          id="layout.firstPage"
          label={t("settings.layout.firstPage")}
          hint={t("settings.layout.firstPageHint")}
        >
          <ToolbarSelect
            label={t("settings.layout.firstPage")}
            value={openTo}
            onChange={(value) => {
              const reopen = value === "last";
              if (!!userPrefs?.reopenTabsOnLogin !== reopen) {
                onPrefsChange?.({ reopenTabsOnLogin: reopen });
                savePrefs({ reopenTabsOnLogin: reopen });
              }
              if (!reopen) setLayout({ startPage: value });
            }}
            options={[
              ...startPages,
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
          {layoutSwitch("tabRefreshButton")}
          {layoutSwitch("tabCloseButton")}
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
