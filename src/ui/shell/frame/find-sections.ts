import { requestManage } from "@/manage/manage-requests";
import { KNOWN_HOSTS_PAGE } from "@/hosts/known-hosts/page-id";
import { activityTarget } from "@/registry/activity-types";
import type { RecentActivityItem } from "@/api/dashboard-api";
import { docsUrl, DOCS_URL } from "@/lib/docs";
import { APP_VERSION } from "@/lib/app-version";
import { reportBetaFeedbackUrl } from "@/lib/issue-url";
import { isPrerelease } from "@/lib/prerelease";
import { openBugReport } from "@/shell/report-bug";
import { canOpenHostEditor } from "@/hosts/editor/host-permissions";
import type { Host, Tab, TabType } from "@/types/ui-types";
import {
  defaultConnectAction,
  hostActionsFor,
  runHostAction,
  type HostActionDef,
} from "@/registry/host-contributions";
import {
  filterPaletteItems,
  paletteEntriesFor,
  type PaletteEntryDef,
  type PaletteGroupDef,
  type PaletteItemDef,
} from "@/registry/palette-registry";
import type { TabShellCallbacks } from "@/registry/tab-registry";
import { getTabType } from "@/registry/tab-registry";
import { isElectron } from "@/lib/electron";
import { lockApp } from "@/lib/app-lock";
import { pluginIcon } from "@/shell/plugin-icon-component";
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
import type { PageDef } from "./pages";
import { openPageWith } from "./open-page";
import { connectSections, otherNames } from "./find-extra";
import type { FindItem, FindSection, IconComponent } from "./find-types";
import type { ClosedTab } from "@/shell/closed-tabs";
import type { PluginSummary } from "@/api/plugins-api";
import type { ShellController } from "@/shell/controller/types";

const HOST_LIMIT = 8;
const SECTION_LIMIT = 6;

/** Everything the sections are built from. */
export interface FindInput {
  query: string;
  needle: string;
  searching: boolean;
  withHosts: boolean;
  t: (key: string, options?: Record<string, unknown>) => string;
  hosts: ShellController["hosts"];
  isAdmin: boolean;
  callbacks: TabShellCallbacks;
  tabs: Pick<
    ShellController["tabs"],
    "open" | "openSingleton" | "connectHost" | "reopenClosed"
  >;
  /** The open tabs at the time an item runs. */
  openTabs: () => { list: Tab[]; activeId: string } | undefined;
  target: Tab | undefined;
  closed: readonly ClosedTab[];
  recent: RecentActivityItem[];
  lockOn: boolean;
  pages: PageDef[];
  hostActions: HostActionDef[];
  paletteEntries: PaletteEntryDef[];
  paletteGroups: PaletteGroupDef[];
  groupItems: Record<string, PaletteItemDef[]>;
  has: (permission: string) => boolean;
  plugins: PluginSummary[];
  more: FindMore | null;
}

export type FindMore = typeof import("./find-more");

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

/** All items in order, for arrow key moves across sections. */
export function flattenSections(sections: FindSection[]): FindItem[] {
  return sections.flatMap((section) => section.items);
}

/**
 * Enter runs the first item, so a page called just what was typed goes above
 * longer names that only contain it. Docs and links open another site and stay
 * where they are.
 */
export function exactFirst(
  sections: FindSection[],
  needle: string,
): FindSection[] {
  const exact = (item: FindItem) =>
    !item.disabled && item.label.toLowerCase() === needle;
  const up = (section: FindSection) =>
    section.id !== "docs" &&
    section.id !== "links" &&
    section.items.some(exact);
  return [
    ...sections.filter(up).map((section) => ({
      ...section,
      items: [
        ...section.items.filter(exact),
        ...section.items.filter((item) => !exact(item)),
      ],
    })),
    ...sections.filter((section) => !up(section)),
  ];
}

function matcher({ searching, needle }: FindInput) {
  return (...texts: (string | undefined)[]) =>
    !searching || texts.some((text) => text?.toLowerCase().includes(needle));
}

/** A section, or nothing when it came out empty. */
function section(
  id: string,
  label: string,
  items: FindItem[],
): FindSection | null {
  return items.length ? { id, label, items } : null;
}

function recentSection(input: FindInput): FindSection | null {
  const { withHosts, searching, recent, hosts, tabs, t } = input;
  if (!withHosts || searching) return null;
  const items = recent.flatMap((entry) => {
    const host = hosts.list.find((host) => host.id === String(entry.hostId));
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
  return section("recent", t("commandPalette.recentActivity"), items);
}

function closedSection(input: FindInput): FindSection | null {
  const { closed, searching, withHosts, tabs, t } = input;
  if (!searching && !withHosts) return null;
  const matches = matcher(input);
  const items = closed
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
  return section("closed", t("nav.recentlyClosed"), items);
}

function hostItem(input: FindInput, host: Host): FindItem {
  const { hostActions, paletteEntries, callbacks, hosts, tabs, t } = input;
  const edit: FindItem[] = canOpenHostEditor(host)
    ? [{ id: "edit", label: t("hosts.editHost"), run: () => hosts.edit(host) }]
    : [];
  return {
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
      ...paletteEntriesFor(paletteEntries, "host", host).map((entry) => ({
        id: entry.id,
        label: t(entry.titleKey),
        run: () => entry.run(callbacks, host),
      })),
      ...edit,
    ],
    run: () => {
      const action = defaultConnectAction(hostActions, host);
      if (action) runHostAction(action, host, callbacks);
      else tabs.connectHost(host);
    },
  };
}

function hostSection(input: FindInput): FindSection | null {
  const { withHosts, searching, needle, hosts, t } = input;
  if (!withHosts && !searching) return null;
  const found = (
    searching
      ? hosts.list.filter((host) => hostMatches(host, needle))
      : hosts.list
  ).slice(0, HOST_LIMIT);
  return section(
    "hosts",
    t("frame.find.hosts"),
    found.map((host) => hostItem(input, host)),
  );
}

function actionSection(input: FindInput): FindSection | null {
  const { searching, withHosts, callbacks, tabs, isAdmin, lockOn, t } = input;
  if (!searching && !withHosts) return null;
  const items: FindItem[] = [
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
  ];
  if (lockOn)
    items.push({
      id: "lock",
      label: t("frame.lockApp"),
      icon: LockIcon,
      run: lockApp,
    });
  if (isAdmin)
    items.push({
      id: "admin",
      label: t("commandPalette.adminSettings"),
      icon: ShieldIcon,
      run: () =>
        tabs.openSingleton("settings", undefined, undefined, {
          section: "login",
          revealAt: Date.now(),
        }),
    });
  return section(
    "actions",
    t("frame.find.actions"),
    items.filter((item) => matcher(input)(item.label)),
  );
}

function pageSection(input: FindInput): FindSection | null {
  const { searching, pages, openTabs, tabs, t } = input;
  if (!searching) return null;
  const matches = matcher(input);
  const items = [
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
    .filter((page) => matches(page.label, ...otherNames(page.id)))
    .slice(0, SECTION_LIMIT)
    .map((page) => ({
      ...page,
      id: `page-${page.id}`,
      run: () => {
        const now = openTabs();
        if (!now) return;
        openPageWith(
          {
            tabs: now.list,
            activeId: now.activeId,
            openSingleton: (type) => tabs.openSingleton(type as TabType),
          },
          page.id,
        );
      },
    }));
  return section("pages", t("frame.find.pages"), items);
}

function settingsSection(input: FindInput): FindSection | null {
  const { more, searching, needle, isAdmin, has, plugins, tabs, t } = input;
  if (!more || !searching) return null;
  const viewer = { isAdmin, isDesktop: isElectron(), has };
  const pageIds = more.pluginPageIds(plugins, isAdmin);
  const hits = more.searchSettings(
    more.searchItems(viewer, plugins, pageIds),
    needle,
    t,
  );
  const placeLabel = (place: string) => {
    if (!place.startsWith("plugin:")) return t(`settings.place.${place}`);
    const plugin = plugins.find((p) => `plugin:${p.id}` === place);
    return plugin ? pluginName(t, plugin) : place;
  };
  return section(
    "settings",
    t("nav.settings"),
    hits.slice(0, SECTION_LIMIT).map(({ place, entry }) => ({
      id: `settings-${place}-${entry.id}`,
      label: t(more.labelKeyOf(entry)),
      detail: placeLabel(place),
      icon: GearIcon,
      run: () =>
        tabs.openSingleton("settings", undefined, undefined, {
          section: place.startsWith("plugin:") ? place : `place:${place}`,
          reveal: entry.id,
          revealAt: Date.now(),
        }),
    })),
  );
}

/** What features add to the list, like snippets. */
function groupSections(input: FindInput): (FindSection | null)[] {
  const { searching, withHosts, needle, groupItems, target, callbacks, t } =
    input;
  if (!searching && !withHosts) return [];
  return input.paletteGroups.map((group) =>
    section(
      `group-${group.id}`,
      t(group.titleKey),
      filterPaletteItems(groupItems[group.id] ?? [], needle)
        .slice(0, SECTION_LIMIT)
        .map((item) => {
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
    ),
  );
}

function commandSection(input: FindInput): FindSection | null {
  const { searching, withHosts, paletteEntries, callbacks, t } = input;
  if (!searching && !withHosts) return null;
  const matches = matcher(input);
  return section(
    "commands",
    t("frame.find.commands"),
    paletteEntriesFor(paletteEntries, "global")
      .filter((entry) => matches(t(entry.titleKey), ...(entry.keywords ?? [])))
      .slice(0, SECTION_LIMIT)
      .map((entry) => ({
        id: `command-${entry.id}`,
        label: t(entry.titleKey),
        icon: entry.icon
          ? (pluginIcon(entry.icon) as IconComponent)
          : undefined,
        run: () => entry.run(callbacks),
      })),
  );
}

function openLink(url: string) {
  window.open(url, "_blank", "noopener,noreferrer");
}

function docsSection(input: FindInput): FindSection | null {
  const { searching, more, needle, t } = input;
  if (!searching) return null;
  const found = more?.searchDocs(needle, SECTION_LIMIT) ?? [];
  return section(
    "docs",
    t("frame.find.docs"),
    found.map((page) => ({
      id: `docs-${page.path}`,
      label: page.title,
      detail: page.heading,
      icon: BookIcon,
      run: () => openLink(`${DOCS_URL}/${page.path}`),
    })),
  );
}

function linkSection(input: FindInput): FindSection | null {
  const { t } = input;
  const link = (id: string, key: string, url: string) => ({
    id,
    label: t(key),
    run: () => openLink(url),
  });
  const links = [
    link("docs", "commandPalette.documentation", docsUrl()),
    link("github", "dashboard.github", "https://github.com/Termix-SSH/Termix"),
    link(
      "discord",
      "dashboard.discord",
      "https://discord.com/invite/jVQGdvHDrf",
    ),
    { id: "report", label: t("dashboard.reportBug"), run: openBugReport },
  ];
  if (isPrerelease(APP_VERSION))
    links.push(
      link(
        "feedback",
        "newUi.sidebar.userProfile.sendBetaFeedback",
        reportBetaFeedbackUrl(APP_VERSION),
      ),
    );
  const matches = matcher(input);
  return section(
    "links",
    t("commandPalette.links"),
    links.filter((item) => matches(item.label)),
  );
}

/** Every section of "Find anything", in order. */
export function findSections(input: FindInput): FindSection[] {
  const sections = [
    recentSection(input),
    closedSection(input),
    hostSection(input),
    ...connectSections(
      input.query,
      input.pages,
      input.tabs.openSingleton,
      input.t,
    ),
    actionSection(input),
    pageSection(input),
    settingsSection(input),
    ...groupSections(input),
    commandSection(input),
    docsSection(input),
    linkSection(input),
  ].filter((found): found is FindSection => found !== null);
  return exactFirst(sections, input.needle);
}
