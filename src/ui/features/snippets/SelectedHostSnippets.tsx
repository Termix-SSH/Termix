import { useEffect, useMemo, useState } from "react";
import { useHosts, usePluginApi, useSettings, useTranslation } from "@/app-api";
import { shareAllows } from "@/hosts/editor/host-permissions";
import { Button } from "@/components/button";
import { LoadingState } from "@/components/loading-state";
import { InlineView } from "@/components/surface/surface-scope";
import { createSnippetsApi } from "./snippets-api";
import { readSnippetSettings } from "./settings";
import type { Snippet } from "./types";
import { useSnippetRunner } from "./use-snippet-runner";

export function SelectedHostSnippets({
  ids,
  close,
}: {
  ids: string[];
  close: () => void;
}) {
  const { t } = useTranslation();
  const { hosts } = useHosts();
  const api = usePluginApi();
  const client = useMemo(() => createSnippetsApi(api), [api]);
  const [snippets, setSnippets] = useState<Snippet[] | null>(null);
  const [failed, setFailed] = useState(false);
  const { runOnHosts, dialog } = useSnippetRunner(
    readSnippetSettings(useSettings("user").values).confirmExecution,
  );
  useEffect(() => {
    let active = true;
    void client
      .list()
      .then((items) => {
        if (active) setSnippets(items.filter((item) => !item.isNote));
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [client]);
  const targets = hosts
    .filter(
      (host) =>
        ids.includes(host.id) && host.enableSsh && shareAllows(host, "edit"),
    )
    .map((host) => ({ ...host, id: Number(host.id) }));
  return (
    <>
      <span data-overlay="" hidden />
      <InlineView
        open
        title={t("runSelected", { count: ids.length })}
        onOpenChange={(open) => {
          if (!open) close();
        }}
      >
        {failed ? (
          t("loadFailed")
        ) : !snippets ? (
          <LoadingState />
        ) : snippets.length ? (
          snippets.map((snippet) => (
            <Button
              key={snippet.id}
              disabled={targets.length !== ids.length}
              onClick={() => runOnHosts(snippet, targets)}
            >
              {snippet.name}
            </Button>
          ))
        ) : (
          t("emptyTitle")
        )}
      </InlineView>
      {dialog}
    </>
  );
}
