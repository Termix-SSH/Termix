import { useEffect, useMemo, useState } from "react";
import { CopyIcon, ZapIcon } from "@/components/icons";
import { toast } from "sonner";
import { usePluginApi, useTranslation } from "@/app-api";
import { Input } from "@/components/input";
import { List, ListRow, ListRowAction } from "@/components/list";
import { WidgetTitle } from "@/lib/widget-title";
import { LoadingState } from "@/components/loading-state";
import { looksLikeSecret } from "@/types/command-secrets";
import { copyToClipboard } from "@/lib/clipboard";
import {
  GRID_SIZE,
  type SnippetsWidgetConfig,
  type WidgetComponentProps,
  type WidgetDefinition,
  type WidgetEditFormProps,
} from "./homepage";
import { createSnippetsApi } from "./snippets-api";
import type { Snippet } from "./types";

const DEFAULT_MAX = 8;

function SnippetsWidget({
  widget,
  config,
}: WidgetComponentProps<SnippetsWidgetConfig>) {
  const { t } = useTranslation();
  const api = usePluginApi();
  const client = useMemo(() => createSnippetsApi(api), [api]);
  const [snippets, setSnippets] = useState<Snippet[] | null>(null);

  useEffect(() => {
    let live = true;
    client
      .list()
      .then((rows) => live && setSnippets(rows))
      .catch(() => live && setSnippets([]));
    return () => {
      live = false;
    };
  }, [client]);

  const max = config.maxItems > 0 ? config.maxItems : DEFAULT_MAX;
  const copy = async (snippet: Snippet) => {
    if (
      await copyToClipboard(snippet.content, {
        secret: looksLikeSecret(snippet.content),
      })
    )
      toast.success(t("widget.copied"));
  };

  return (
    <div className="flex h-full w-full flex-col overflow-hidden">
      <WidgetTitle title={widget.title} icon={<ZapIcon size={12} />} />
      {!snippets ? (
        <LoadingState compact label={t("widget.loading")} />
      ) : (
        <List
          fill
          empty={
            <p className="p-3 text-small text-fg-dim">{t("widget.empty")}</p>
          }
        >
          {snippets.slice(0, max).map((snippet, index) => (
            <ListRow
              key={snippet.id}
              title={snippet.name}
              actions={
                <ListRowAction
                  label={t("widget.copy")}
                  onClick={() => void copy(snippet)}
                >
                  <CopyIcon />
                </ListRowAction>
              }
            />
          ))}
        </List>
      )}
    </div>
  );
}

function SnippetsWidgetEditForm({
  config,
  onChange,
}: WidgetEditFormProps<SnippetsWidgetConfig>) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-1">
      <label className="text-small font-strong text-fg-dim">
        {t("widget.maxItems")}
      </label>
      <Input
        type="number"
        min={1}
        max={50}
        value={config.maxItems}
        onChange={(e) =>
          onChange({ ...config, maxItems: Number(e.target.value) || 1 })
        }
      />
    </div>
  );
}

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
