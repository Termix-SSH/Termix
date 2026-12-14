import { useTranslation } from "react-i18next";
import { Switch } from "@/components/switch";
import { ToolbarSelect } from "@/components/panel-layout";
import { usePluginUiPreferences } from "@/app-api";
import { actionOrder, useHostActions } from "@/sidebar/host-contributions";
import type {
  HostClickBehavior,
  HostDensity,
  HostRowFields,
  HostSidebarPreferences,
  HostTrayTrigger,
} from "@/types/host-sidebar-preferences";
import {
  HOST_PAGE_TAB,
  hostToolsMode,
  showsInBar,
} from "@/features/classic-layout/sidebar/tree/host-bar-actions";
import { stripedRows } from "@/features/classic-layout/sidebar/striped-rows";
import { useHostSidebarPreferences } from "@/features/classic-layout/sidebar/tree/hooks/useHostSidebarPreferences";
import { Advanced, Muted, PlaceBody, SettingRow } from "../parts";

type Display = HostSidebarPreferences["display"];

const ROW_FIELDS: {
  key: keyof HostRowFields;
  id: string;
  needsAddress?: boolean;
}[] = [
  { key: "showAddress", id: "hosts.address" },
  { key: "showUsername", id: "hosts.username", needsAddress: true },
  { key: "showPort", id: "hosts.port", needsAddress: true },
  { key: "showPinIcon", id: "hosts.pin" },
  { key: "showSharedBadge", id: "hosts.shared" },
  { key: "showBadges", id: "hosts.badges" },
];

/** Settings > Host list: how host rows in the sidebar look and what a click does. */
export default function HostListPlace() {
  const { t } = useTranslation();
  const { preferences, update } = useHostSidebarPreferences();
  const display = preferences.display;
  const set = (patch: Partial<Display>) =>
    update((prev) => ({ ...prev, display: { ...prev.display, ...patch } }));
  const actions = [...useHostActions()].sort(
    (a, b) => actionOrder(a) - actionOrder(b) || a.id.localeCompare(b.id),
  );
  const hostPage = actions.find((action) => action.tabType === HOST_PAGE_TAB);
  const layoutPrefs = usePluginUiPreferences<{
    hostTools?: string;
    clickAction?: string;
  }>();
  const mode = hostToolsMode(layoutPrefs.values.hostTools);
  const pageOnly = !!hostPage && mode === "only";
  // The old Host page click choice now lives in Tool to open.
  const clickBehavior =
    display.hostClickBehavior === "hostPage"
      ? "focusExisting"
      : display.hostClickBehavior;
  const clickAction =
    layoutPrefs.values.clickAction ??
    (display.hostClickBehavior === "hostPage" ? (hostPage?.id ?? "") : "");

  const toggle = (id: string, key: keyof Display, disabled = false) => (
    <SettingRow id={id} label={t(`hosts.${key}`)} hint={t(`hosts.${key}Desc`)}>
      <Switch
        checked={key === "stripedRows" ? stripedRows(display) : !!display[key]}
        disabled={disabled}
        onCheckedChange={(on) => set({ [key]: on })}
      />
    </SettingRow>
  );

  return (
    <PlaceBody>
      <Muted>{t("hosts.customizeSidebarDescription")}</Muted>
      <SettingRow id="hosts.density" label={t("hosts.displayDensity")}>
        <ToolbarSelect
          value={display.density}
          label={t("hosts.displayDensity")}
          onChange={(density) => set({ density: density as HostDensity })}
          options={[
            {
              value: "comfortable",
              label: t("hosts.displayDensityComfortable"),
            },
            { value: "compact", label: t("hosts.displayDensityCompact") },
          ]}
        />
      </SettingRow>
      <SettingRow
        id="hosts.tags"
        label={t("settings.hosts.tags")}
        hint={t("settings.hosts.tagsHint")}
      >
        <Switch
          checked={display.showTags}
          onCheckedChange={(on) => set({ showTags: on })}
        />
      </SettingRow>
      <SettingRow
        id="hosts.click"
        label={t("hostTools.existingTabBehavior")}
        hint={t("hosts.hostClickBehaviorDesc")}
      >
        <ToolbarSelect
          value={clickBehavior}
          disabled={pageOnly}
          label={t("hostTools.existingTabBehavior")}
          onChange={(value) =>
            set({ hostClickBehavior: value as HostClickBehavior })
          }
          options={[
            { value: "newTab", label: t("hosts.hostClickNewTab") },
            {
              value: "focusExisting",
              label: t("hosts.hostClickFocusExisting"),
            },
            {
              value: "focusExistingDoubleClickNew",
              label: t("hosts.hostClickFocusExistingDoubleNew"),
            },
          ]}
        />
      </SettingRow>
      {!pageOnly && actions.length > 1 && (
        <SettingRow
          id="hosts.clickOpens"
          label={t("hostTools.clickOpens")}
          hint={t("hostTools.clickOpensDesc")}
        >
          <ToolbarSelect
            value={clickAction || "auto"}
            label={t("hostTools.clickOpens")}
            onChange={(value) => {
              layoutPrefs.set("clickAction", value === "auto" ? null : value);
              if (display.hostClickBehavior === "hostPage")
                set({ hostClickBehavior: "focusExisting" });
            }}
            options={[
              { value: "auto", label: t("hostTools.clickAuto") },
              ...actions.map((action) => ({
                value: action.id,
                label: t(action.titleKey),
              })),
            ]}
          />
        </SettingRow>
      )}
      {hostPage && (
        <SettingRow
          id="hosts.toolsMode"
          label={t("hostTools.mode")}
          hint={t("hostTools.modeDesc")}
        >
          <ToolbarSelect
            value={mode}
            label={t("hostTools.mode")}
            onChange={(value) =>
              layoutPrefs.set("hostTools", value === "tab" ? null : value)
            }
            options={[
              { value: "tab", label: t("hostTools.modeTab") },
              { value: "page", label: t("hostTools.modePage") },
              { value: "only", label: t("hostTools.modeOnly") },
            ]}
          />
        </SettingRow>
      )}
      {toggle(
        "hosts.doubleClick",
        "openOnDoubleClick",
        display.hostClickBehavior === "focusExistingDoubleClickNew",
      )}
      <Advanced>
        {ROW_FIELDS.map(({ key, id, needsAddress }) => (
          <SettingRow
            key={key}
            id={id}
            label={t(`hosts.${key}`)}
            hint={t(`hosts.${key}Desc`)}
          >
            <Switch
              checked={display[key]}
              disabled={needsAddress && !display.showAddress}
              onCheckedChange={(on) => set({ [key]: on })}
            />
          </SettingRow>
        ))}
        {toggle("hosts.striped", "stripedRows")}
        {toggle("hosts.folderPaths", "showFolderPaths")}
        {toggle("hosts.closeOnOpen", "closeOnOpen")}
        <SettingRow
          id="hosts.actions"
          label={t("hosts.actionsVisibility")}
          hint={t("hosts.actionsVisibilityDesc")}
        >
          <ToolbarSelect
            value={display.trayTrigger}
            label={t("hosts.actionsVisibility")}
            onChange={(value) => set({ trayTrigger: value as HostTrayTrigger })}
            options={[
              { value: "always", label: t("hosts.actionsAlways") },
              { value: "actionsOnly", label: t("hosts.actionsOnly") },
              { value: "hover", label: t("hosts.actionsHover") },
              { value: "click", label: t("hosts.actionsClick") },
            ]}
          />
        </SettingRow>
        {actions.length > 0 && !pageOnly && (
          <SettingRow
            id="hosts.barActions"
            label={t("hosts.connectBarTitle")}
            hint={`${t("hosts.connectBarDesc")} ${t("hostTools.perHostHint")}`}
            wide
          >
            {actions.map((action) => (
              <label
                key={action.id}
                className="flex h-row items-center justify-between gap-2 text-normal text-fg"
              >
                {t(action.titleKey)}
                <Switch
                  aria-label={t(action.titleKey)}
                  checked={showsInBar(display.barActions, action)}
                  onCheckedChange={(on) =>
                    set({
                      barActions: { ...display.barActions, [action.id]: on },
                    })
                  }
                />
              </label>
            ))}
          </SettingRow>
        )}
      </Advanced>
    </PlaceBody>
  );
}
