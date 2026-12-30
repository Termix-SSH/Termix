import { useContext, useMemo } from "react";
import { useTranslation } from "@/app-api";
import { IconButton } from "@/components/button";
import { Pane } from "@/components/pane";
import { SearchIcon, ServerIcon } from "@/components/icons";
import { useEndSide } from "@/i18n/direction";
import { useShell } from "@/shell/controller/shell-context";
import { usePagePins, usePages } from "./pages";
import { PageMenu } from "./PageMenu";
import { Footer } from "./SidebarFooter";
import { SidebarSessions } from "./SidebarSessions";
import { SIDEBAR_ID } from "./SkipLinks";
import { HostRowFrameContext } from "./host-row-frame";
import { tabsByHost } from "./tabs-by-host";

/** The collapsed sidebar: search, pinned pages and open hosts as icons. */
export function CompactSidebar({
  right,
  sessions,
}: {
  right: boolean;
  /** List the sessions no host stands for, when there is no tab bar. */
  sessions: boolean;
}) {
  const { t } = useTranslation();
  const tabList = useShell((shell) => shell.tabs.list);
  const callbacks = useShell((shell) => shell.callbacks);
  const openPalette = useShell((shell) => shell.palette.open);
  const rows = useContext(HostRowFrameContext);
  const pages = usePages();
  const { pinned } = usePagePins();
  const endSide = useEndSide();
  const openByHost = useMemo(() => tabsByHost(tabList), [tabList]);
  return (
    <Pane
      as="aside"
      id={SIDEBAR_ID}
      tabIndex={-1}
      area="frame"
      aria-label={t("common.sidebar")}
      edge={right ? "start" : "none"}
      className="flex w-touch shrink-0 flex-col items-center gap-1 overflow-y-auto py-2"
    >
      <PageMenu side={endSide} />
      <IconButton label={t("frame.findAnything")} onClick={openPalette}>
        <SearchIcon />
      </IconButton>
      {pinned.map((id) => {
        const page = pages.find((p) => p.id === id);
        if (!page) return null;
        const Icon = page.icon ?? page.pluginIcon ?? ServerIcon;
        return (
          <IconButton
            key={id}
            label={page.label}
            onClick={() => callbacks.openRailView(id)}
          >
            <Icon />
          </IconButton>
        );
      })}
      {[...openByHost].map(([id, group]) => (
        <IconButton
          key={id}
          label={group[0].host!.name}
          onClick={() => rows?.get().activate(id)}
        >
          <ServerIcon />
        </IconButton>
      ))}
      <SidebarSessions enabled={sessions} compact />
      <div className="mt-auto">
        <Footer compact />
      </div>
    </Pane>
  );
}
