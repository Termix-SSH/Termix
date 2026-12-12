export interface ToolbarButtonLayout {
  order: string[];
  hidden: string[];
}

const stringList = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string")
    : [];

export function readButtonLayout(value: unknown): ToolbarButtonLayout {
  let parsed = value;
  if (typeof parsed === "string") {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      parsed = null;
    }
  }
  if (!parsed || typeof parsed !== "object") return { order: [], hidden: [] };
  const layout = parsed as Partial<Record<keyof ToolbarButtonLayout, unknown>>;
  return { order: stringList(layout.order), hidden: stringList(layout.hidden) };
}

export function arrangeButtons<T extends { id: string }>(
  available: T[],
  layout: ToolbarButtonLayout,
): T[] {
  const rank = new Map(layout.order.map((id, index) => [id, index]));
  return available
    .map((item, index) => ({ item, index }))
    .sort((a, b) => {
      const rankA = rank.get(a.item.id) ?? layout.order.length + a.index;
      const rankB = rank.get(b.item.id) ?? layout.order.length + b.index;
      return rankA - rankB;
    })
    .map(({ item }) => item);
}

export type PanelSide = "right" | "left" | "bottom";

/** How a host wants the panel bar beside its terminal. */
export interface PanelSettings {
  enabled: boolean;
  side: PanelSide;
  buttons: ToolbarButtonLayout;
}

export const DEFAULT_PANEL_SETTINGS: PanelSettings = {
  enabled: true,
  side: "right",
  buttons: { order: [], hidden: [] },
};

/** Same as readPanelSettings, from this plugin's own host values. */
export function readPanelValues(
  values: Record<string, unknown>,
): PanelSettings {
  const side = values.terminalPanelSide;
  return {
    enabled: values.enableTerminalPanels !== false,
    side: side === "left" || side === "bottom" ? side : "right",
    buttons: readButtonLayout(values.terminalPanelButtons),
  };
}

/** The panel bar's host settings, as the host payload carries them. */
export function readPanelSettings(
  host: object | null | undefined,
): PanelSettings {
  const values =
    (
      host as {
        pluginSettings?: Record<string, Record<string, unknown>>;
      } | null
    )?.pluginSettings?.["ssh-terminal"] ?? {};
  return readPanelValues(values);
}
