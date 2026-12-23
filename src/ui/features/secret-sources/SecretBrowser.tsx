import { useEffect, useId, useState } from "react";
import { usePluginApi, useTabs, useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { ArrowLeftIcon, FileDirectoryIcon, KeyIcon } from "@/components/icons";
import { Input } from "@/components/input";
import { List, ListRow } from "@/components/list";
import { LoadingState } from "@/components/loading-state";
import { Select } from "@/components/select";
import { Switch } from "@/components/switch";
import {
  errorData,
  toPickPath,
  UNLOCK_TAB_ID,
  type PickField,
  type PickItem,
  type SecretSource,
} from "./types";
import { apiErrorMessage } from "@/lib/error-message";

type Place = { path: string; name: string };

type Listing =
  | { state: "loading" }
  | { state: "locked" }
  | { state: "failed"; message: string }
  | { state: "items"; items: PickItem[]; truncated: boolean };

/**
 * Looks through one source for a secret: folders, then items, then the fields
 * of an item. It only ever sees names and references, never values.
 */
export function SecretBrowser({
  sources,
  onPick,
  onUsername,
}: {
  sources: SecretSource[];
  onPick: (reference: string) => void;
  onUsername?: (reference: string) => void;
}) {
  const { t } = useTranslation();
  const api = usePluginApi();
  const tabs = useTabs();
  const ids = useId();
  const [sourceId, setSourceId] = useState(sources[0]?.id ?? "");
  const [start, setStart] = useState("");
  const [search, setSearch] = useState("");
  const [stack, setStack] = useState<Place[]>([]);
  const [item, setItem] = useState<PickItem | null>(null);
  const [listing, setListing] = useState<Listing>({ state: "loading" });
  const [fields, setFields] = useState<PickField[] | null>(null);
  const [withUsername, setWithUsername] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const source = sources.find((entry) => entry.id === sourceId) ?? sources[0];
  const id = source?.id ?? "";
  // A Vault token often may not list from the top, only under a path.
  const typed = source?.kind === "hashicorp-vault";
  const path = stack.at(-1)?.path ?? (typed ? toPickPath(start) : "");

  const failure = (error: unknown): Listing => {
    const data = errorData(error);
    if (data.locked) return { state: "locked" };
    return {
      state: "failed",
      message: data.denied
        ? t(typed ? "picker.denied" : "picker.deniedAll")
        : apiErrorMessage(error, t("picker.failed")),
    };
  };

  useEffect(() => {
    if (!id || item) return;
    let live = true;
    setListing({ state: "loading" });
    const timer = window.setTimeout(() => {
      const query = new URLSearchParams({ path, search });
      api
        .get<{ items: PickItem[]; truncated: boolean }>(`/${id}/items?${query}`)
        .then(({ data }) => {
          if (live) setListing({ state: "items", ...data });
        })
        .catch((error) => {
          if (live) setListing(failure(error));
        });
    }, 250);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
    // failure only reads t, which would restart the request on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, id, path, search, item, attempt]);

  const openItem = async (row: PickItem) => {
    setItem(row);
    setFields(null);
    setWithUsername(false);
    try {
      const query = new URLSearchParams({ item: row.path });
      const { data } = await api.get<{ fields: PickField[] }>(
        `/${id}/fields?${query}`,
      );
      setFields(data.fields);
    } catch (error) {
      setItem(null);
      setListing(failure(error));
    }
  };

  const open = (row: PickItem) => {
    if (row.type === "folder") {
      setStack((before) => [...before, { path: row.path, name: row.name }]);
      setSearch("");
    } else if (row.reference) {
      onPick(row.reference);
    } else {
      void openItem(row);
    }
  };

  const reset = () => {
    setStack([]);
    setItem(null);
    setSearch("");
  };

  const back = () => {
    if (item) setItem(null);
    else setStack((before) => before.slice(0, -1));
  };

  const username = fields?.find((field) => field.name === "username");

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {sources.length > 1 && (
          <Select
            aria-label={t("picker.source")}
            value={id}
            onValueChange={(value) => {
              setSourceId(value);
              setStart("");
              reset();
            }}
            options={sources.map((entry) => ({
              value: entry.id,
              label: entry.name,
            }))}
          />
        )}
        {typed && !item && stack.length === 0 && (
          <Input
            className="min-w-0 flex-1 font-mono"
            aria-label={t("picker.path")}
            placeholder={t("picker.pathPlaceholder")}
            value={start}
            onChange={(event) => setStart(event.target.value)}
          />
        )}
        {!item && (
          <Input
            className="min-w-0 flex-1"
            aria-label={t("picker.search")}
            placeholder={t("picker.search")}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        )}
      </div>
      {(item || stack.length > 0) && (
        <div className="flex min-w-0 items-center gap-2">
          <Button size="sm" variant="ghost" onClick={back}>
            <ArrowLeftIcon />
            {t("common.back")}
          </Button>
          <span className="min-w-0 truncate text-small text-fg-dim">
            {[
              ...stack.map((place) => place.name),
              ...(item ? [item.name] : []),
            ].join(" / ")}
          </span>
        </div>
      )}
      {item ? (
        !fields ? (
          <LoadingState compact />
        ) : (
          <>
            <List
              label={item.name}
              empty={<ListRow title={t("picker.empty")} />}
            >
              {fields.map((field) => (
                <ListRow
                  key={field.reference}
                  icon={<KeyIcon className="size-icon" />}
                  title={field.name}
                  onSelect={() => {
                    onPick(field.reference);
                    if (withUsername && username) {
                      onUsername?.(username.reference);
                    }
                  }}
                />
              ))}
            </List>
            {onUsername && username && (
              <div className="flex items-center gap-2">
                <Switch
                  id={`${ids}-username`}
                  checked={withUsername}
                  onCheckedChange={setWithUsername}
                />
                <label htmlFor={`${ids}-username`} className="text-normal">
                  {t("picker.useUsername")}
                </label>
              </div>
            )}
          </>
        )
      ) : listing.state === "loading" ? (
        <LoadingState compact label={t("picker.loading")} />
      ) : listing.state === "locked" ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-small text-fg-dim">{t("picker.locked")}</span>
          <Button
            size="sm"
            onClick={() => tabs.openSingletonTab(UNLOCK_TAB_ID)}
          >
            {t("unlock.toggle")}
          </Button>
          <Button size="sm" onClick={() => setAttempt((n) => n + 1)}>
            {t("common.refresh")}
          </Button>
        </div>
      ) : listing.state === "failed" ? (
        <p role="alert" className="text-small text-error">
          {listing.message}
        </p>
      ) : (
        <>
          <List
            label={source?.name}
            empty={<ListRow title={t("picker.empty")} />}
            className="max-h-dialog overflow-y-auto"
          >
            {listing.items.map((row) => (
              <ListRow
                key={`${row.type}:${row.path}:${row.id}`}
                icon={
                  row.type === "folder" ? (
                    <FileDirectoryIcon className="size-icon" />
                  ) : (
                    <KeyIcon className="size-icon" />
                  )
                }
                title={row.name}
                detail={row.folder ?? undefined}
                onSelect={() => open(row)}
              />
            ))}
          </List>
          {listing.truncated && (
            <p className="text-small text-fg-dim">{t("picker.truncated")}</p>
          )}
        </>
      )}
    </div>
  );
}
