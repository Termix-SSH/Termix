import { useMemo, type ComponentType } from "react";
import {
  useHost,
  type PluginHostRecord,
  type TabProps,
  type TermixApp,
} from "@/app-api";
import { editHostAction } from "@/components/connection/connection-status";
import { GlobeIcon } from "@/components/icons";
import { lazyPart } from "@/lib/lazy-part";
import { setWebPagesApp } from "./api";
import {
  openPage,
  openPages,
  openTunnelPage,
  pagesOf,
  TAB_TYPE,
  type TunnelPage,
} from "./pages";

const WebPageTab = lazyPart(() =>
  import("./WebPageTab").then((m) => m.WebPageTab),
);
const WebPageStandalone = lazyPart(() =>
  import("./WebPageStandalone").then((m) => m.WebPageStandalone),
);
const HostPagesCard = lazyPart(() =>
  import("./HostPagesCard").then((m) => m.HostPagesCard),
);
const HostWebPagesSection = lazyPart(() =>
  import("./HostWebPagesSection").then((m) => m.HostWebPagesSection),
);

function WebPagesTab({ host, tab, isVisible, shell }: TabProps) {
  // The saved host, so an edited page is not the one the tab was opened with.
  const saved = useHost(host?.id) ?? host;
  const edit = useMemo(
    () => editHostAction(shell, saved?.id),
    [shell, saved?.id],
  );
  const endpointId = tab.data?.endpointId;
  if (!saved) return null;
  return (
    <WebPageTab
      host={saved}
      endpointId={typeof endpointId === "string" ? endpointId : undefined}
      tunnel={tab.data?.tunnel as TunnelPage | undefined}
      tabId={tab.id}
      isVisible={isVisible}
      onEditHost={edit}
    />
  );
}

export function activate(app: TermixApp): void {
  setWebPagesApp(app);
  app.onDispose(() => setWebPagesApp(null));

  // Host actions filter synchronously, so the permission is read once here.
  let canUse = true;
  void app.hasPermission("use").then((allowed) => {
    canUse = allowed;
  });

  app.registerTab(TAB_TYPE, WebPagesTab, {
    icon: GlobeIcon,
    titleKey: "webPages.title",
    requiresHost: true,
    noHostMessageKey: "tab.noHost",
    // A saved tab would connect to a device by itself after a login.
    persistent: false,
    inLayouts: false,
    standalone: WebPageStandalone,
    preload: () => import("./WebPageTab"),
  });

  // The Tunnels screen shows a port it can't reach directly through this.
  void app.hasPermission("use").then((allowed) => {
    if (!allowed) return;
    app.registerExtension("tunnels.openWeb", {
      id: "web-endpoint.tunnel",
      open: openTunnelPage,
    });
  });

  app.registerHostAction({
    id: TAB_TYPE,
    titleKey: "webPages.title",
    icon: GlobeIcon,
    kind: "open",
    order: 80,
    when: (host) => canUse && pagesOf(host).length > 0,
    label: (host) => {
      const pages = pagesOf(host);
      return pages.length === 1 ? pages[0].label : undefined;
    },
    run: openPages,
    items: (host) =>
      pagesOf(host).map((page) => ({
        id: page.id,
        label: page.label,
        run: (target, shell) => openPage(target, page, shell),
      })),
  });

  app.registerSlotContribution("host-page.tiles", {
    actionId: "web-endpoint.pages",
    titleKey: "webPages.title",
    icon: GlobeIcon,
    kind: "component",
    component: HostPagesCard as unknown as ComponentType<
      Record<string, unknown>
    >,
    // Where a page's certificate end shows, so only https pages count.
    when: (context?: { host?: unknown }) =>
      !context?.host ||
      (canUse &&
        pagesOf(context.host as PluginHostRecord).some(
          (page) => page.scheme === "https",
        )),
  });

  app.registerHostEditorSection({
    id: "web-endpoint",
    group: "top",
    titleKey: "webPages.title",
    icon: GlobeIcon,
    order: 80,
    component: HostWebPagesSection,
  });
}
