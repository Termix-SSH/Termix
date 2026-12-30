import { useId, useState, type ReactNode } from "react";
import { useTabs, useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { ArrowLeftIcon, FileDirectoryIcon, KeyIcon } from "@/components/icons";
import { Input } from "@/components/input";
import { List, ListRow } from "@/components/list";
import { LoadingState } from "@/components/loading-state";
import { Select } from "@/components/select";
import { Switch } from "@/components/switch";
import {
  toPickPath,
  UNLOCK_TAB_ID,
  type PickItem,
  type SecretSource,
} from "./types";
import {
  useItemFields,
  useItems,
  type Items,
  type Loaded,
} from "./use-listing";

type Place = { path: string; name: string };

/** A request of the picker: waiting, locked, failed, or what it brought. */
function LoadedView<T>({
  loaded,
  onRetry,
  children,
}: {
  loaded: Loaded<T>;
  onRetry: () => void;
  children: (data: T) => ReactNode;
}) {
  const { t } = useTranslation();
  const tabs = useTabs();
  switch (loaded.state) {
    case "loading":
      return <LoadingState compact label={t("picker.loading")} />;
    case "locked":
      return (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-small text-fg-dim">{t("picker.locked")}</span>
          <Button
            size="sm"
            onClick={() => tabs.openSingletonTab(UNLOCK_TAB_ID)}
          >
            {t("unlock.toggle")}
          </Button>
          <Button size="sm" onClick={onRetry}>
            {t("common.refresh")}
          </Button>
        </div>
      );
    case "failed":
      return (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="min-w-0 text-small text-error">
            {loaded.message}
          </p>
          <Button size="sm" onClick={onRetry}>
            {t("common.refresh")}
          </Button>
        </div>
      );
    case "ready":
      return children(loaded.data);
  }
}

function ItemList({
  name,
  listing,
  onOpen,
}: {
  name?: string;
  listing: Items;
  onOpen: (row: PickItem) => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      <List
        label={name}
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
            onSelect={() => onOpen(row)}
          />
        ))}
      </List>
      {listing.truncated && (
        <p className="text-small text-fg-dim">{t("picker.truncated")}</p>
      )}
    </>
  );
}

/** The fields of one item, with its user name to take along. */
function ItemFields({
  sourceId,
  item,
  onPick,
  onUsername,
}: {
  sourceId: string;
  item: PickItem;
  onPick: (reference: string) => void;
  onUsername?: (reference: string) => void;
}) {
  const { t } = useTranslation();
  const switchId = useId();
  const [withUsername, setWithUsername] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const loaded = useItemFields(sourceId, item, attempt);

  return (
    <LoadedView loaded={loaded} onRetry={() => setAttempt((n) => n + 1)}>
      {({ fields }) => {
        const username = fields.find((field) => field.name === "username");
        return (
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
                  id={switchId}
                  checked={withUsername}
                  onCheckedChange={setWithUsername}
                />
                <label htmlFor={switchId} className="text-normal">
                  {t("picker.useUsername")}
                </label>
              </div>
            )}
          </>
        );
      }}
    </LoadedView>
  );
}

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
  const [sourceId, setSourceId] = useState(sources[0]?.id ?? "");
  const [start, setStart] = useState("");
  const [search, setSearch] = useState("");
  const [stack, setStack] = useState<Place[]>([]);
  const [item, setItem] = useState<PickItem | null>(null);
  const [attempt, setAttempt] = useState(0);
  const source = sources.find((entry) => entry.id === sourceId) ?? sources[0];
  const id = source?.id ?? "";
  // A Vault token often may not list from the top, only under a path.
  const typed = source?.kind === "hashicorp-vault";
  const path = stack.at(-1)?.path ?? (typed ? toPickPath(start) : "");
  const listing = useItems(id, {
    path,
    search,
    typed,
    paused: !!item,
    attempt,
  });

  const open = (row: PickItem) => {
    if (row.type === "folder") {
      setStack((before) => [...before, { path: row.path, name: row.name }]);
      setSearch("");
    } else if (row.reference) {
      onPick(row.reference);
    } else {
      setItem(row);
    }
  };

  const changeSource = (value: string) => {
    setSourceId(value);
    setStart("");
    setStack([]);
    setItem(null);
    setSearch("");
  };

  const back = () => {
    if (item) setItem(null);
    else setStack((before) => before.slice(0, -1));
  };

  const places = [...stack, ...(item ? [item] : [])];

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {sources.length > 1 && (
          <Select
            aria-label={t("picker.source")}
            value={id}
            onValueChange={changeSource}
            options={sources.map((entry) => ({
              value: entry.id,
              label: entry.name,
            }))}
          />
        )}
        {typed && places.length === 0 && (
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
      {places.length > 0 && (
        <div className="flex min-w-0 items-center gap-2">
          <Button size="sm" variant="ghost" onClick={back}>
            <ArrowLeftIcon />
            {t("common.back")}
          </Button>
          <span className="min-w-0 truncate text-small text-fg-dim">
            {places.map((place) => place.name).join(" / ")}
          </span>
        </div>
      )}
      {item ? (
        <ItemFields
          key={item.path}
          sourceId={id}
          item={item}
          onPick={onPick}
          onUsername={onUsername}
        />
      ) : (
        <LoadedView loaded={listing} onRetry={() => setAttempt((n) => n + 1)}>
          {(data) => (
            <ItemList name={source?.name} listing={data} onOpen={open} />
          )}
        </LoadedView>
      )}
    </div>
  );
}
