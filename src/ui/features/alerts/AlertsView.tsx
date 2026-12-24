import { useEffect, useMemo, useState } from "react";
import { usePluginApi, useTranslation } from "@/app-api";
import { IconButton } from "@/components/button";
import { SlidersIcon } from "@/components/icons";
import { ToolbarSelect } from "@/components/panel-layout";
import { ViewTabs } from "@/components/view-tabs";
import { useIsMobile } from "@/hooks/use-mobile";
import { useOpenSettingsPage } from "@/lib/use-open-settings-page";
import { createAlertsApi } from "./api";
import { ChannelsView } from "./ChannelsView";
import { HistoryView } from "./HistoryView";
import { MaintenanceView } from "./MaintenanceView";
import type { MaintenanceStore } from "./maintenance-store";
import { RulesView } from "./RulesView";
import type { AlertsStore } from "./store";
import type { Section, SectionRequests } from "./sections";

const SECTIONS: Array<{ id: Section; labelKey: string }> = [
  { id: "inbox", labelKey: "sections.history" },
  { id: "rules", labelKey: "sections.rules" },
  { id: "channels", labelKey: "sections.channels" },
  { id: "maintenance", labelKey: "sections.maintenance" },
];

/** The Alerts page: History, Rules, Channels and Maintenance. */
export function AlertsView({
  store,
  sections,
  maintenance,
}: {
  store: AlertsStore;
  sections: SectionRequests;
  maintenance: MaintenanceStore;
}) {
  const { t } = useTranslation();
  const isMobile = useIsMobile();
  const client = usePluginApi();
  const api = useMemo(() => createAlertsApi(client), [client]);
  const [section, setSection] = useState<Section>(
    () => sections.take() ?? "inbox",
  );
  const openSettingsPage = useOpenSettingsPage();

  useEffect(
    () =>
      sections.subscribe((requested) => {
        sections.take();
        setSection(requested);
      }),
    [sections],
  );

  const options = SECTIONS.map(({ id, labelKey }) => ({
    id,
    label: t(labelKey),
  }));
  const tabs = isMobile ? (
    <ToolbarSelect<Section>
      label={t("nav.alerts")}
      value={section}
      onChange={setSection}
      options={options.map((tab) => ({ value: tab.id, label: tab.label }))}
    />
  ) : (
    <ViewTabs
      tabs={options}
      value={section}
      onChange={setSection}
      label={t("nav.alerts")}
    />
  );
  const end = (
    <IconButton
      label={t("alertSettings.title")}
      onClick={() => openSettingsPage("plugin:alerts")}
    >
      <SlidersIcon />
    </IconButton>
  );

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      {section === "inbox" && (
        <HistoryView
          store={store}
          tabs={tabs}
          end={end}
          sections={sections}
        />
      )}
      {section === "rules" && <RulesView api={api} tabs={tabs} end={end} />}
      {section === "channels" && (
        <ChannelsView api={api} tabs={tabs} end={end} />
      )}
      {section === "maintenance" && (
        <MaintenanceView
          api={api}
          store={maintenance}
          tabs={tabs}
          end={end}
        />
      )}
    </div>
  );
}
