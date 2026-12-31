import { useState, type ComponentType } from "react";
import { getWidgetType } from "../widgets/WidgetRegistry";
import { useTranslation } from "@/app-api";
import { Input } from "@/components/input";
import { InlineView } from "@/components/surface/surface-scope";
import { FormFooter } from "@/components/form-row";

import type { CanvasWidget } from "../types.js";
import { ServiceLinkEditForm } from "./ServiceLinkEditForm";
import { FolderEditForm } from "./FolderEditForm";
import { NotesEditForm } from "./NotesEditForm";
import { BookmarkListEditForm } from "./BookmarkListEditForm";
import { ClockEditForm } from "./ClockEditForm";
import { HostStatusEditForm } from "./HostStatusEditForm";
import { WeatherEditForm } from "./WeatherEditForm";
import { IframeEditForm } from "./IframeEditForm";
import { RssFeedEditForm } from "./RssFeedEditForm";
import { HostGridEditForm } from "./HostGridEditForm";
import { PingStatusEditForm } from "./PingStatusEditForm";
import { RecentActivityEditForm } from "./RecentActivityEditForm";
import { TermixUptimeEditForm } from "./TermixUptimeEditForm";
import { SystemOverviewEditForm } from "./SystemOverviewEditForm";
import { SshTerminalEditForm } from "./SshTerminalEditForm";
import { QuickConnectEditForm } from "./QuickConnectEditForm";
import { CalendarEditForm } from "./CalendarEditForm";
import { CountdownEditForm } from "./CountdownEditForm";
import { SearchBarEditForm } from "./SearchBarEditForm";
import { TextBannerEditForm } from "./TextBannerEditForm";
import { ImageWidgetEditForm } from "./ImageWidgetEditForm";
import { MarkdownNotesEditForm } from "./MarkdownNotesEditForm";
import { CustomApiEditForm } from "./CustomApiEditForm";
import { ServiceGridEditForm } from "./ServiceGridEditForm";
import { DashboardLinksEditForm } from "./DashboardLinksEditForm";
import { SearchLinksEditForm } from "./SearchLinksEditForm";
import { LinkTreeEditForm } from "./LinkTreeEditForm";
import { validateClockTimezone } from "../clock-timezone";

type ConfigForm = ComponentType<{
  config: Record<string, unknown>;
  onChange: (config: Record<string, unknown>) => void;
}>;

/** Each form reads its own widget's settings out of the stored object. */
function form<C>(
  component: ComponentType<{ config: C; onChange: (config: C) => void }>,
): ConfigForm {
  return component as unknown as ConfigForm;
}

const FORMS: Record<string, ConfigForm> = {
  service_link: form(ServiceLinkEditForm),
  folder: form(FolderEditForm),
  notes: form(NotesEditForm),
  bookmark_list: form(BookmarkListEditForm),
  clock: form(ClockEditForm),
  host_status: form(HostStatusEditForm),
  weather: form(WeatherEditForm),
  iframe_embed: form(IframeEditForm),
  rss_feed: form(RssFeedEditForm),
  host_grid: form(HostGridEditForm),
  ping_status: form(PingStatusEditForm),
  recent_activity: form(RecentActivityEditForm),
  termix_uptime: form(TermixUptimeEditForm),
  system_overview: form(SystemOverviewEditForm),
  ssh_terminal: form(SshTerminalEditForm),
  quick_connect: form(QuickConnectEditForm),
  calendar: form(CalendarEditForm),
  countdown: form(CountdownEditForm),
  search_bar: form(SearchBarEditForm),
  text_banner: form(TextBannerEditForm),
  image_widget: form(ImageWidgetEditForm),
  markdown_notes: form(MarkdownNotesEditForm),
  custom_api: form(CustomApiEditForm),
  service_grid: form(ServiceGridEditForm),
  dashboard_links: form(DashboardLinksEditForm),
  search_links: form(SearchLinksEditForm),
  link_tree: form(LinkTreeEditForm),
};

interface WidgetEditDialogProps {
  widget: CanvasWidget | null;
  onSave: (
    id: number,
    title: string | null,
    config: Record<string, unknown>,
  ) => void;
  onClose: () => void;
}

export function WidgetEditDialog({
  widget,
  onSave,
  onClose,
}: WidgetEditDialogProps) {
  const { t } = useTranslation();
  const [title, setTitle] = useState(widget?.title ?? "");
  const [config, setConfig] = useState<Record<string, unknown>>(
    widget?.config ?? {},
  );

  if (!widget) return null;

  // Configs that need checking before they can be stored. The clock keeps the
  // normalized zone rather than the raw input, so "America/New York" is filed
  // as "America/New_York"; the form flags an unusable one and Save stays off.
  const clockTimezone =
    widget.typeId === "clock" ? validateClockTimezone(config.timezone) : null;
  const configInvalid = clockTimezone ? !clockTimezone.valid : false;

  const handleSave = () => {
    if (configInvalid) return;
    onSave(
      widget.id,
      title || null,
      clockTimezone ? { ...config, timezone: clockTimezone.timezone } : config,
    );
    onClose();
  };

  // Plugin widgets bring their own form.
  const EditForm = Object.hasOwn(FORMS, widget.typeId)
    ? FORMS[widget.typeId]
    : (getWidgetType(widget.typeId)?.editFormComponent as
        ConfigForm | undefined);

  return (
    <InlineView
      open={!!widget}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t("homepage.editWidget")}
      footer={
        <FormFooter
          onCancel={onClose}
          cancelLabel={t("homepage.cancel")}
          onSave={() => void handleSave()}
          saveLabel={t("homepage.save")}
          disabled={configInvalid}
        />
      }
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          <label className="text-small font-strong text-fg-dim">
            {t("homepage.title_label")}
          </label>
          <Input
            aria-label={t("homepage.title_label")}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={t("homepage.widgetTitlePlaceholder")}
            className="h-control text-normal"
          />
        </div>
        {EditForm && <EditForm config={config} onChange={setConfig} />}
      </div>
    </InlineView>
  );
}
