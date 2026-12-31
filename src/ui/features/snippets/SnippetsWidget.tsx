import { DEFAULT_MAX } from "@/features/snippets/homepage";
import { useEffect, useMemo, useState } from "react";
import { CopyIcon, ZapIcon } from "@/components/icons";
import { toast } from "sonner";
import { usePluginApi, useTranslation } from "@/app-api";
import { Input } from "@/components/input";
import { List, ListRow, ListRowAction } from "@/components/list";
import { WidgetTitle } from "@/components/widget-title";
import { LoadingState } from "@/components/loading-state";
import { copyToClipboard } from "@/lib/clipboard";
import type { SnippetsWidgetConfig } from "./homepage";
import { createSnippetsApi } from "./snippets-api";
import type { Snippet } from "./types";
import {
  type WidgetComponentProps,
  type WidgetEditFormProps,
} from "@/registry/homepage-widget";

export function SnippetsWidget({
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
        secret: "check",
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
          {snippets.slice(0, max).map((snippet) => (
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

export function SnippetsWidgetEditForm({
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
        aria-label={t("widget.maxItems")}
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
