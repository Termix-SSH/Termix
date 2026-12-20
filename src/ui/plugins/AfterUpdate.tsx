import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { UploadIcon } from "@/components/icons";
import { Button } from "@/components/button";
import { GroupHeading, PANEL } from "@/components/panel-layout";
import { ListBadge, ListRow } from "@/components/list";
import { LoadingState } from "@/components/loading-state";
import {
  getAfterUpdate,
  restoreOldPlugin,
  uploadOldPluginsFile,
  type AfterUpdateView,
  type OldPluginEntry,
} from "@/api/plugins-after-update-api";

const POLL_MS = 15_000;

function errorText(error: unknown): string {
  const data = (error as { response?: { data?: { error?: unknown } } })
    ?.response?.data;
  if (typeof data?.error === "string") return data.error;
  return error instanceof Error ? error.message : String(error);
}

/**
 * The plugins an older Termix shipped, after the update. Null until loaded,
 * and stays null for people who may not manage plugins or servers that never
 * updated from a version that shipped plugins.
 */
export function useAfterUpdate(enabled: boolean) {
  const [view, setView] = useState<AfterUpdateView | null>(null);
  const [loaded, setLoaded] = useState(false);
  const reload = useCallback(async () => {
    try {
      setView(await getAfterUpdate());
    } catch {
      setView(null);
    } finally {
      setLoaded(true);
    }
  }, []);
  useEffect(() => {
    if (enabled) void reload();
  }, [enabled, reload]);
  const waiting = !!view?.plugins.some((p) => p.status === "waiting");
  useEffect(() => {
    if (!enabled || !waiting) return;
    const timer = setInterval(() => void reload(), POLL_MS);
    return () => clearInterval(timer);
  }, [enabled, waiting, reload]);
  return { view, loaded, reload };
}

const GROUPS: Array<{
  status: OldPluginEntry["status"];
  title: string;
  hint?: string;
}> = [
  { status: "failed", title: "failed", hint: "failedHint" },
  { status: "waiting", title: "waiting" },
  { status: "back", title: "back" },
  { status: "off", title: "off", hint: "offHint" },
  { status: "retired", title: "retired", hint: "retiredHint" },
];

export function AfterUpdateSection({
  view,
  onChanged,
  readOnly,
}: {
  view: AfterUpdateView | null;
  onChanged: () => Promise<void> | void;
  readOnly?: boolean;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  if (!view) return <LoadingState />;

  const restore = async (entry: OldPluginEntry) => {
    setBusy(entry.id);
    try {
      const result = await restoreOldPlugin(entry.id);
      if (result?.status === "back") {
        toast.success(
          t("plugins.manager.afterUpdate.isBack", { name: entry.name }),
        );
      } else if (result) {
        toast.error(
          t("plugins.manager.afterUpdate.restoreFailed", {
            name: entry.name,
            error: result.error ?? "",
          }),
        );
      }
    } catch (error) {
      toast.error(
        t("plugins.manager.afterUpdate.restoreFailed", {
          name: entry.name,
          error: errorText(error),
        }),
      );
    } finally {
      setBusy(null);
      await onChanged();
    }
  };

  const upload = async (file: File) => {
    setBusy("file");
    try {
      const count = await uploadOldPluginsFile(file);
      toast.success(t("plugins.manager.afterUpdate.fileTaken", { count }));
    } catch (error) {
      toast.error(
        t("plugins.manager.afterUpdate.fileFailed", {
          error: errorText(error),
        }),
      );
    } finally {
      setBusy(null);
      await onChanged();
    }
  };

  const action = (entry: OldPluginEntry) => {
    if (readOnly || entry.status === "back" || entry.status === "retired")
      return undefined;
    const label =
      entry.status === "off"
        ? t("plugins.manager.afterUpdate.turnOn")
        : t("plugins.manager.afterUpdate.retry");
    return (
      <Button
        variant="ghost"
        size="sm"
        disabled={busy !== null}
        onClick={() => void restore(entry)}
      >
        {busy === entry.id ? t("plugins.manager.afterUpdate.working") : label}
      </Button>
    );
  };

  const meta = (entry: OldPluginEntry) => {
    if (entry.status === "failed" && entry.error)
      return (
        <span className="block whitespace-normal break-words">
          {entry.error}
        </span>
      );
    if (entry.status === "waiting") {
      const message = entry.nextTryAt
        ? t("plugins.manager.afterUpdate.nextTry", {
            time: new Date(entry.nextTryAt).toLocaleTimeString(),
          })
        : t("plugins.manager.afterUpdate.downloading");
      return (
        <span className="block whitespace-normal break-words">{message}</span>
      );
    }
    if (entry.status === "back" && entry.version)
      return t("plugins.manager.afterUpdate.version", {
        version: entry.version,
      });
    return undefined;
  };

  return (
    <div className="flex flex-col gap-2 p-2">
      <p className={`${PANEL.body} text-small text-fg-dim`}>
        {view.fromVersion
          ? t("plugins.manager.afterUpdate.intro", {
              version: view.fromVersion,
            })
          : t("plugins.manager.afterUpdate.introNoVersion")}
      </p>

      {GROUPS.map((group) => {
        const entries = view.plugins.filter((p) => p.status === group.status);
        if (entries.length === 0) return null;
        return (
          <section key={group.status} className="flex flex-col gap-2 p-2">
            <GroupHeading
              className="px-3 pt-3 pb-1"
              title={t(`plugins.manager.afterUpdate.${group.title}`)}
              count={entries.length}
            />
            {group.hint && (
              <p className="px-3 pb-2 text-small text-fg-dim">
                {t(`plugins.manager.afterUpdate.${group.hint}`)}
              </p>
            )}
            {entries.map((entry) => (
              <ListRow
                boxed
                key={entry.id}
                title={entry.name}
                tone={
                  entry.status === "failed"
                    ? "destructive"
                    : entry.status === "back"
                      ? "success"
                      : "muted"
                }
                badges={
                  <ListBadge>
                    {t("plugins.manager.afterUpdate.unmaintained")}
                  </ListBadge>
                }
                meta={meta(entry)}
                trailing={action(entry)}
              />
            ))}
          </section>
        );
      })}

      {view.builtIn.length > 0 && (
        <section className="flex flex-col gap-2 p-2">
          <GroupHeading
            className="px-3 pt-3 pb-1"
            title={t("plugins.manager.afterUpdate.builtIn")}
            count={view.builtIn.length}
          />
          <p className="px-3 pb-2 text-small text-fg-dim">
            {t("plugins.manager.afterUpdate.builtInHint")}
          </p>
          {view.builtIn.map((feature) => (
            <ListRow boxed key={feature.id} title={feature.name} tone="brand" />
          ))}
        </section>
      )}

      <section className="flex flex-col gap-2 p-2">
        <GroupHeading
          className="px-3 pt-3 pb-1"
          title={t("plugins.manager.afterUpdate.fileTitle")}
        />
        <div className="flex flex-wrap items-center gap-3 px-3 pb-3">
          <p className="min-w-0 flex-1 text-small text-fg-dim">
            {view.offlineFile
              ? t("plugins.manager.afterUpdate.fileUsing", {
                  name: view.offlineFile,
                })
              : t("plugins.manager.afterUpdate.fileHint")}
          </p>
          {!readOnly && (
            <>
              <input
                ref={fileInput}
                type="file"
                accept=".tar,application/x-tar"
                className="hidden"
                aria-label={t("plugins.manager.afterUpdate.pickFile")}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (file) void upload(file);
                }}
              />
              <Button
                variant="outline"
                size="sm"
                className="gap-1"
                disabled={busy !== null}
                onClick={() => fileInput.current?.click()}
              >
                <UploadIcon className="size-icon" />
                {busy === "file"
                  ? t("plugins.manager.afterUpdate.working")
                  : t("plugins.manager.afterUpdate.pickFile")}
              </Button>
            </>
          )}
        </div>
      </section>
    </div>
  );
}
