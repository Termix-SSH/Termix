import type { HostEditorSectionDef } from "@/sidebar/HostManagerTabs";

/** The core items in the Edit host list, in the order they show. */
export const CORE_GROUPS = [
  "general",
  "login",
  "terminal",
  "files",
  "remote",
  "docker",
  "stats",
  "tunnels",
  "network",
  "sharing",
] as const;

export type CoreGroupId = (typeof CORE_GROUPS)[number];

export interface EditorGroup {
  id: string;
  /** A t() key for core items, or the section's own label key. */
  labelKey: string;
  label?: string;
  /** Registered sections shown under this item. */
  sections: HostEditorSectionDef[];
}

const PLUGIN_GROUPS: Record<string, CoreGroupId> = {
  "ssh-terminal": "terminal",
  snippets: "terminal",
  "file-manager": "files",
  "remote-desktop": "remote",
  docker: "docker",
  "host-metrics": "stats",
  "host-status": "stats",
  tunnels: "tunnels",
};

const SECTION_GROUPS: Record<string, CoreGroupId> = {
  terminal: "terminal",
  snippets: "terminal",
  ftp: "files",
  webdav: "files",
  smb: "files",
  rdp: "remote",
  vnc: "remote",
  telnet: "remote",
  "remote-desktop-display": "remote",
  "host-metrics": "stats",
  tunnels: "tunnels",
};

/** Which core item a registered section belongs under, if any. */
export function coreGroupOf(section: HostEditorSectionDef): CoreGroupId | null {
  const featureId = section.id.startsWith("feature:")
    ? section.id.slice("feature:".length)
    : null;
  return (
    SECTION_GROUPS[section.id] ??
    (featureId ? PLUGIN_GROUPS[featureId] : undefined) ??
    (section.pluginId ? PLUGIN_GROUPS[section.pluginId] : undefined) ??
    null
  );
}

function sectionShown(
  section: HostEditorSectionDef,
  protocols: Record<string, boolean>,
  defaultsMode: boolean,
): boolean {
  if (defaultsMode) return !!section.defaults;
  if (section.defaults === "only") return false;
  // SSH group sections were always under SSH, so they need it on.
  if (section.group === "ssh" && !protocols.enableSsh) return false;
  if (!section.visible) return true;
  try {
    return section.visible(protocols);
  } catch {
    return false;
  }
}

/**
 * The items in the Edit host list for these connection types. Core items
 * show when they apply; a section no core item covers gets its own item.
 */
export function editorGroups(
  sections: HostEditorSectionDef[],
  protocols: Record<string, boolean>,
  options: { defaultsMode?: boolean; canShare?: boolean } = {},
): EditorGroup[] {
  const defaultsMode = !!options.defaultsMode;
  const ssh = defaultsMode || !!protocols.enableSsh;
  const shown = sections.filter((section) =>
    sectionShown(section, protocols, defaultsMode),
  );
  const byGroup = new Map<string, HostEditorSectionDef[]>();
  const extra: EditorGroup[] = [];
  for (const section of shown) {
    const group = coreGroupOf(section);
    if (!group) {
      extra.push({
        id: section.id,
        labelKey: section.labelKey,
        label: section.label,
        sections: [section],
      });
      continue;
    }
    const list = byGroup.get(group);
    if (list) list.push(section);
    else byGroup.set(group, [section]);
  }

  // Core items with core fields of their own show even with no section.
  const own: Partial<Record<CoreGroupId, boolean>> = {
    general: true,
    login: ssh,
    terminal: ssh,
    stats: true,
    network: ssh || defaultsMode,
    sharing: !defaultsMode && !!options.canShare,
  };
  const groups: EditorGroup[] = [];
  for (const id of CORE_GROUPS) {
    const list = byGroup.get(id) ?? [];
    if (!own[id] && list.length === 0) continue;
    groups.push({ id, labelKey: `hostEditor.group.${id}`, sections: list });
  }
  return [...groups, ...extra];
}
