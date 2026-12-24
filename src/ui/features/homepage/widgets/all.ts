// Every built-in widget. Importing one registers it; load-widgets.ts loads
// this file once a dashboard needs widgets.
import "./ServiceLinkWidget";
import "./ClockWidget";
import "./NotesWidget";
import "./BookmarkListWidget";
import "./HostStatusWidget";
import "./FolderWidget";
import "./WeatherWidget";
import "./IframeWidget";
import "./RssFeedWidget";
import "./HostGridWidget";
import "./PingStatusWidget";
import "./RecentActivityWidget";
import "./TermixUptimeWidget";
import "./SystemOverviewWidget";
import "./SshTerminalWidget";
import "./QuickConnectWidget";
import "./CalendarWidget";
import "./CountdownWidget";
import "./SearchBarWidget";
import "./TextBannerWidget";
import "./ImageWidget";
import "./MarkdownNotesWidget";
import "./CustomApiWidget";
import "./ServiceGridWidget";
import "./DashboardLinksWidget";
import "./SearchLinksWidget";
import "./LinkTreeWidget";

export { registeredWidgets } from "./WidgetRegistry";
