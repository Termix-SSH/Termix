import { DEFAULT_MAX } from "@/features/snippets/homepage";
import { ZapIcon } from "@/components/icons";
import { lazyPart } from "@/lib/lazy-part";
import { type SnippetsWidgetConfig } from "./homepage";
import { GRID_SIZE, type WidgetDefinition } from "@/registry/homepage-widget";

const SnippetsWidget = lazyPart(() =>
  import("./SnippetsWidget").then((m) => m.SnippetsWidget),
);
const SnippetsWidgetEditForm = lazyPart(() =>
  import("./SnippetsWidget").then((m) => m.SnippetsWidgetEditForm),
);

/** Registered by the plugin while it runs. */
export const snippetsWidget: WidgetDefinition<SnippetsWidgetConfig> = {
  id: "snippets_widget",
  name: "Snippets",
  description: "Your saved snippets, one click to copy",
  category: "system",
  icon: <ZapIcon size={16} />,
  defaultConfig: { maxItems: DEFAULT_MAX },
  defaultSize: { w: GRID_SIZE * 10, h: GRID_SIZE * 8 },
  minSize: { w: GRID_SIZE * 6, h: GRID_SIZE * 5 },
  components: { view: SnippetsWidget, editForm: SnippetsWidgetEditForm },
};
