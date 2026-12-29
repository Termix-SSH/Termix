import type { HostActionDef } from "@/registry/host-contributions";
import type { Host, Tab } from "@/types/ui-types";

/** Tools that come first in the row, in this order. The rest follow. */
const FIRST = [
  "terminal",
  "rdp",
  "vnc",
  "ard",
  "rustdesk",
  "moonlight",
  "telnet",
  "files",
  "docker",
  "host-metrics",
  "tunnel",
];

const rank = (type = "") => {
  const at = FIRST.indexOf(type);
  return at === -1 ? FIRST.length : at;
};

export interface ToolSlot {
  /** The tool's action; none for Overview. */
  action?: HostActionDef;
  type: string;
  /** The first open tab of this tool, which the tool button shows. */
  open?: Tab;
  /** Further open tabs of the same tool, each shown with a close button. */
  extra: Tab[];
}

export interface HostToolLayout {
  tools: ToolSlot[];
  /** Open tabs of this host no tool stands for, like an opened file. */
  loose: Tab[];
  /** Actions with no tab of their own, for the More menu. */
  more: HostActionDef[];
}

/**
 * The host tool row: Overview, then every tool the host offers (one per tab
 * type, so each protocol the host has turned on shows), then every other
 * tab open on the host. Every open tab of the host lands somewhere in it.
 */
export function hostToolLayout(
  actions: HostActionDef[],
  hostTabs: Tab[],
): HostToolLayout {
  const seen = new Set<string>(["host-overview"]);
  const toolActions: HostActionDef[] = [];
  const more: HostActionDef[] = [];
  for (const action of actions) {
    if (!action.tabType || action.items) more.push(action);
    else if (!seen.has(action.tabType)) {
      seen.add(action.tabType);
      toolActions.push(action);
    }
  }
  toolActions.sort((a, b) => rank(a.tabType) - rank(b.tabType));
  const slot = (type: string, action?: HostActionDef): ToolSlot => {
    const [open, ...extra] = hostTabs.filter((tab) => tab.type === type);
    return { action, type, open, extra };
  };
  const tools = [
    slot("host-overview"),
    ...toolActions.map((action) => slot(action.tabType!, action)),
  ];
  const loose = hostTabs.filter((tab) => !seen.has(tab.type));
  return { tools, loose, more };
}

/** Items from the tab menu slot the tool row already offers another way. */
export function hiddenMoreItem(
  actionId: string,
  layout: HostToolLayout,
): boolean {
  if (actionId === "terminal.duplicateTab") return true;
  if (actionId === "snippets.togglePanel") return true;
  return (
    actionId === "file-manager.openFromTab" &&
    layout.tools.some((tool) => tool.type === "files")
  );
}

/**
 * The name of a second tab of a tool, or of a tab no tool stands for. Tabs
 * carry the host's name, which says nothing in the host's own row, so they
 * get the tool's name and a number unless they have a name of their own.
 */
export function toolTabLabel(
  tab: Tab,
  host: Host,
  title: string,
  index: number,
): string {
  if (tab.customLabel) return tab.customLabel;
  const name = host.name || host.ip || "";
  const label = tab.label ?? "";
  if (label && (!name || !label.startsWith(name))) return label;
  return index > 1 ? `${title} ${index}` : title;
}
