import { requestManage } from "@/manage/manage-requests";
import { KNOWN_HOSTS_PAGE } from "@/hosts/known-hosts/page-id";
import { activityTarget } from "@/lib/activity-types";
import {
  getRecentActivity,
  type RecentActivityItem,
} from "@/api/dashboard-api";
import { docsUrl, DOCS_URL } from "@/lib/docs";
import { APP_VERSION } from "@/lib/app-version";
import { reportBetaFeedbackUrl } from "@/lib/issue-url";
import { isPrerelease } from "@/lib/prerelease";
import { openBugReport } from "@/shell/report-bug";
import { canOpenHostEditor } from "@/hosts/editor/host-permissions";
import { useEffect, useMemo, useState, type ComponentType } from "react";
import type { Host } from "@/types/ui-types";
import {
  defaultConnectAction,
  hostActionsFor,
  runHostAction,
  useHostActions,
} from "@/sidebar/host-contributions";
import {
  filterPaletteItems,
  loadPaletteGroup,
  paletteEntriesFor,
  usePaletteEntries,
  usePaletteGroups,
  type PaletteItemDef,
} from "@/shell/palette-registry";
import { useShellController } from "@/shell/controller/ShellControllerProvider";
import { useTranslation } from "@/app-api";
import { isElectron } from "@/lib/electron";
import { lockApp, useAppLock } from "@/lib/app-lock";
import { pluginIcon } from "@/shell/plugin-icon";
import { labelKeyOf } from "@/settings/places";
import { pluginPageIds, searchItems, searchSettings } from "@/settings/search";
import { usePermissions } from "@/hooks/use-permissions";
import { useInstalledPlugins } from "@/hooks/use-installed-plugins";
import { pluginName } from "@/lib/plugin-i18n";
import {
  BookIcon,
  GearIcon,
  HistoryIcon,
  KeyIcon,
  LockIcon,
  PlusIcon,
  ServerIcon,
  ShieldIcon,
} from "@/components/icons";
import { usePages } from "./pages";
import { openPageWith } from "./open-page";
import { useClosedTabs } from "@/shell/closed-tabs";
import { getTabType } from "@/shell/tab-registry";

type IconComponent = ComponentType<{ className?: string; size?: number }>;

export interface FindItem {
  id: string;
  label: string;
  detail?: string;
  icon?: IconComponent;
  /** Greyed out, with the reason as the detail. */
  disabled?: boolean;
  actions?: FindItem[];
  run: () => void;
}

export interface FindSection {
  id: "hosts" | "actions" | "pages" | "settings" | "commands" | string;
  label: string;
  items: FindItem[];
}

const HOST_LIMIT = 8;
const SECTION_LIMIT = 6;

export function hostMatches(host: Host, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return [
    host.name,
    host.ip,
    host.username,
    host.folder,
    ...(host.tags ?? []),
    ...(host.customFields ?? []).map((field) => field.value),
  ]
    .filter(Boolean)
    .some((text) => String(text).toLowerCase().includes(needle));
}

type DocsSearch = typeof import("@/lib/docs-search").searchDocs;

/** The docs list ships with the app and loads at the first search. */
function useDocsSearch(searching: boolean): DocsSearch | null {
  const [search, setSearch] = useState<DocsSearch | null>(null);
  useEffect(() => {
    if (!searching || search) return;
    let live = true;
    void import("@/lib/docs-search")
      .then((module) => {
        if (live) setSearch(() => module.searchDocs);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [searching, search]);
  return search;
}

/**
 * Everything "Find anything" finds, in sections. The sidebar box shows all
 * but hosts under the filtered tree; the box over the page shows hosts too.
 * Both use this one hook so they always find the same things.
 */
export function useFindSections(
  query: string,
  { hosts: withHosts }: { hosts: boolean },
): FindSection[] {
  const { t } = useTranslation();
  const shell = useShellController();
  const pages = usePages();
  const hostActions = useHostActions();
  const paletteEntries = usePaletteEntries();
  const paletteGroups = usePaletteGroups();
  const { has } = usePermissions();
  const plugins = useInstalledPlugins();
  const [groupItems, setGroupItems] = useState<
    Record<string, PaletteItemDef[]>
  >({});
  const needle = query.trim().toLowerCase();
  const searching = needle.length > 0;
  const docsSearch = useDocsSearch(searching);

  // Snippets and other plugin lists load the first time someone searches.
  useEffect(() => {
    if (!searching) return;
    let cancelled = false;
    for (const group of paletteGroups) {
      void loadPaletteGroup(group).then((items) => {
        if (!cancelled)
          setGroupItems((prev) => ({ ...prev, [group.id]: items }));
      });
    }
    return () => {
      cancelled = true;
    };
  }, [searching, paletteGroups]);

  // Rows of places not opened yet have their names in a part that loads late
  const [labels, setLabels] = useState(false);
  useEffect(() => {
    if (!searching) return;
    void import("@/i18n/parts/settings-labels").then(() => setLabels(true));
  }, [searching]);

  const { tabs, hosts, isAdmin, callbacks } = shell;
  const target = tabs.targetTerminal;
  const closed = useClosedTabs();
  const lockOn = useAppLock()?.on === true;
  const [recent, setRecent] = useState<RecentActivityItem[]>([]);
  useEffect(() => {
    if (!withHosts) return;
    let live = true;
    void getRecentActivity(5)
      .then((items) => {
        if (live) setRecent(items);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [withHosts]);

  return useMemo(() => {
    const matches = (...texts: (string | undefined)[]) =>
      !searching || texts.some((text) => text?.toLowerCase().includes(needle));
    const sections: FindSection[] = [];

    if (withHosts && !searching) {
      const items = recent.flatMap((entry) => {
        const host = hosts.list.find(
          (host) => host.id === String(entry.hostId),
        );
        const dest = activityTarget(entry.type);
        return dest && host
          ? [
              {
                id: String(entry.id),
                label: entry.hostName,
                icon: dest.icon,
                run: () => tabs.open(host, dest.tab),
              },
            ]
          : [];
      });
      if (items.length)
        sections.push({
          id: "recent",
          label: t("commandPalette.recentActivity"),
          items,
        });
    }
    const closedItems = closed
      .map((entry) => {
        const key = getTabType(entry.type)?.titleKey;
        return {
          id: `closed-${entry.id}`,
          label: entry.label,
          detail: key ? t(key) : entry.type,
          icon: HistoryIcon as IconComponent,
          run: () => tabs.reopenClosed(entry.id),
        };
      })
      .filter((item) =>
        matches(item.label, item.detail, t("nav.reopenClosedTab")),
      );
    if (closedItems.length && (searching || withHosts)) {
      sections.push({
        id: "closed",
        label: t("nav.recentlyClosed"),
        items: closedItems,
      });
    }
    if (withHosts || searching) {
      const found = (
        searching
          ? hosts.list.filter((host) => hostMatches(host, needle))
          : hosts.list
      ).slice(0, HOST_LIMIT);
      if (found.length) {
        sections.push({
          id: "hosts",
          label: t("frame.find.hosts"),
          items: found.map((host) => ({
            id: `host-${host.id}`,
            label: host.name,
            detail: host.ip,
            icon: ServerIcon,
            actions: [
              ...hostActionsFor(hostActions, host).map((action) => ({
                id: action.id,
                label: action.label?.(host) ?? t(action.titleKey),
                run: () => runHostAction(action, host, callbacks),
              })),
              ...paletteEntriesFor(paletteEntries, "host", host).map(
                (entry) => ({
                  id: entry.id,
                  label: t(entry.titleKey),
                  run: () => entry.run(callbacks, host),
                }),
              ),
              ...(canOpenHostEditor(host)
                ? [
                    {
                      id: "edit",
                      label: t("hosts.editHost"),
                      run: () => hosts.edit(host),
                    },
                  ]
                : []),
            ],
            run: () => {
              const action = defaultConnectAction(hostActions, host);
              if (action) runHostAction(action, host, callbacks);
              else tabs.connectHost(host);
            },
          })),
        });
      }
    }

    const actions: FindItem[] = [
      {
        id: "add-host",
        label: t("frame.addHost"),
        icon: PlusIcon,
        run: () => callbacks.openHostEditor?.(),
      },
      {
        id: "credential",
        label: t("commandPalette.addCredential"),
        icon: KeyIcon,
        run: () => requestManage({ kind: "credential", credentialId: null }),
      },
      {
        id: "known-hosts",
        label: t("credentials.knownHosts"),
        icon: KeyIcon,
        run: () =>
          requestManage({ kind: "credential-page", pageId: KNOWN_HOSTS_PAGE }),
      },
      {
        id: "settings",
        label: t("nav.settings"),
        icon: GearIcon,
        run: () => tabs.openSingleton("settings"),
      },
      ...(lockOn
        ? [
            {
              id: "lock",
              label: t("frame.lockApp"),
              icon: LockIcon,
              run: lockApp,
            },
          ]
        : []),
      ...(isAdmin
        ? [
            {
              id: "admin",
              label: t("commandPalette.adminSettings"),
              icon: ShieldIcon,
              run: () =>
                tabs.openSingleton("settings", undefined, undefined, {
                  section: "login",
                  revealAt: Date.now(),
                }),
            },
          ]
        : []),
    ].filter((item) => matches(item.label));
    if (actions.length && (searching || withHosts)) {
      sections.push({
        id: "actions",
        label: t("frame.find.actions"),
        items: actions,
      });
    }

    const pageItems: FindItem[] = [
      { id: "hosts", label: t("frame.allHosts"), icon: ServerIcon },
      // Hosts is a page too now; list it once.
      ...pages
        .filter((page) => page.id !== "hosts")
        .map((page) => ({
          id: page.id,
          label: page.label,
          icon: (page.icon ?? pluginIcon(page.pluginIcon)) as IconComponent,
        })),
    ]
      .filter((page) => matches(page.label))
      .map((page) => ({
        ...page,
        id: `page-${page.id}`,
        run: () =>
          openPageWith(
            {
              tabs: tabs.list,
              activeId: tabs.activeId,
              openSingleton: (type) => tabs.openSingleton(type),
            },
            page.id,
          ),
      }));
    if (pageItems.length && searching) {
      sections.push({
        id: "pages",
        label: t("frame.find.pages"),
        items: pageItems.slice(0, SECTION_LIMIT),
      });
    }

    if (searching) {
      const viewer = { isAdmin, isDesktop: isElectron(), has };
      const pages = pluginPageIds(plugins, isAdmin);
      const hits = searchSettings(
        searchItems(viewer, plugins, pages),
        needle,
        t,
      );
      const placeLabel = (place: string) => {
        if (!place.startsWith("plugin:")) return t(`settings.place.${place}`);
        const plugin = plugins.find((p) => `plugin:${p.id}` === place);
        return plugin ? pluginName(t, plugin) : place;
      };
      if (hits.length) {
        sections.push({
          id: "settings",
          label: t("nav.settings"),
          items: hits.slice(0, SECTION_LIMIT).map(({ place, entry }) => ({
            id: `settings-${place}-${entry.id}`,
            label: t(labelKeyOf(entry)),
            detail: placeLabel(place),
            icon: GearIcon,
            run: () =>
              tabs.openSingleton("settings", undefined, undefined, {
                section: place.startsWith("plugin:") ? place : `place:${place}`,
                reveal: entry.id,
                revealAt: Date.now(),
              }),
          })),
        });
      }
    }

    if (searching || withHosts) {
      for (const group of paletteGroups) {
        const items = filterPaletteItems(groupItems[group.id] ?? [], needle);
        if (!items.length) continue;
        sections.push({
          id: `group-${group.id}`,
          label: t(group.titleKey),
          items: items.slice(0, SECTION_LIMIT).map((item) => {
            const blocked = !!item.needsTarget && !target;
            return {
              id: `group-${group.id}-${item.id}`,
              label: item.title,
              detail: blocked
                ? t("frame.find.needsTerminal")
                : target && item.needsTarget
                  ? t("frame.find.into", { name: target.label })
                  : item.hint,
              icon: item.icon
                ? (pluginIcon(item.icon) as IconComponent)
                : undefined,
              disabled: blocked,
              run: () => item.run({ targetTab: target, shell: callbacks }),
            };
          }),
        });
      }

      const commands = paletteEntriesFor(paletteEntries, "global")
        .filter((entry) =>
          matches(t(entry.titleKey), ...(entry.keywords ?? [])),
        )
        .slice(0, SECTION_LIMIT)
        .map((entry) => ({
          id: `command-${entry.id}`,
          label: t(entry.titleKey),
          icon: entry.icon
            ? (pluginIcon(entry.icon) as IconComponent)
            : undefined,
          run: () => entry.run(callbacks),
        }));
      if (commands.length) {
        sections.push({
          id: "commands",
          label: t("frame.find.commands"),
          items: commands,
        });
      }
    }
    if (searching) {
      const found = docsSearch?.(needle, SECTION_LIMIT) ?? [];
      if (found.length) {
        sections.push({
          id: "docs",
          label: t("frame.find.docs"),
          items: found.map((page) => ({
            id: `docs-${page.path}`,
            label: page.title,
            detail: page.heading,
            icon: BookIcon,
            run: () =>
              window.open(
                `${DOCS_URL}/${page.path}`,
                "_blank",
                "noopener,noreferrer",
              ),
          })),
        });
      }
    }
    const link = (id: string, key: string, url: string) => ({
      id,
      label: t(key),
      run: () => window.open(url, "_blank", "noopener,noreferrer"),
    });
    const links = [
      link("docs", "commandPalette.documentation", docsUrl()),
      link(
        "github",
        "dashboard.github",
        "https://github.com/Termix-SSH/Termix",
      ),
      link(
        "discord",
        "dashboard.discord",
        "https://discord.com/invite/jVQGdvHDrf",
      ),
      { id: "report", label: t("dashboard.reportBug"), run: openBugReport },
      ...(isPrerelease(APP_VERSION)
        ? [
            link(
              "feedback",
              "newUi.sidebar.userProfile.sendBetaFeedback",
              reportBetaFeedbackUrl(APP_VERSION),
            ),
          ]
        : []),
    ].filter((item) => matches(item.label));
    if (links.length)
      sections.push({
        id: "links",
        label: t("commandPalette.links"),
        items: links,
      });
    return sections;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- labels redraws once the late names arrive
  }, [
    t,
    searching,
    recent,
    needle,
    withHosts,
    hosts,
    hostActions,
    callbacks,
    tabs,
    pages,
    isAdmin,
    lockOn,
    paletteGroups,
    groupItems,
    paletteEntries,
    target,
    has,
    plugins,
    closed,
    docsSearch,
    labels,
  ]);
}

/** All items in order, for arrow key moves across sections. */
export function flattenSections(sections: FindSection[]): FindItem[] {
  return sections.flatMap((section) => section.items);
}
