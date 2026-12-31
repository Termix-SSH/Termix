import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  addRegistry,
  getRegistries,
  previewRegistry,
  removeRegistry,
  setRegistryEnabled,
  type RegistriesState,
  type RegistryPreview,
} from "@/api/plugins-api";
import { Badge } from "@/components/badge";
import { AddButton } from "@/components/button";
import { Card } from "@/components/card";
import { DocsLink } from "@/components/docs-link";
import { Facts } from "@/components/facts";
import { FormFooter } from "@/components/form-row";
import { LibraryIcon, TrashIcon } from "@/components/icons";
import { Input } from "@/components/input";
import { TableLayout } from "@/components/layouts/layouts";
import { LoadingState } from "@/components/loading-state";
import { AdvancedBlock } from "@/components/section-card";
import { useConfirm } from "@/components/surface/surface-hooks";
import { InlineView } from "@/components/surface/surface-scope";
import { Switch } from "@/components/switch";
import { Table, type TableColumn } from "@/components/table";
import { useIsMobile } from "@/hooks/use-mobile";
import { useCommunityConsent } from "./use-plugin-switch";
import { Notice, TryAgain } from "./plugin-list";
import type { PluginsManager } from "./use-plugins-manager";

interface RegistryRow {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
  keyId?: string;
  /** Added by an admin, so it can be removed. */
  custom: boolean;
}

function errorOf(error: unknown): {
  message: string;
  code?: string;
  data: Record<string, unknown>;
} {
  const data = (error as { response?: { data?: Record<string, unknown> } })
    ?.response?.data;
  return {
    message:
      typeof data?.error === "string"
        ? data.error
        : error instanceof Error
          ? error.message
          : String(error),
    code: typeof data?.code === "string" ? data.code : undefined,
    data: data ?? {},
  };
}

/** Where plugins come from: Community, then the ones an admin added. */
export function RegistriesSection({
  views,
  tools,
  notices,
  manager,
  advanced,
}: {
  views?: React.ReactNode;
  tools?: React.ReactNode;
  notices?: React.ReactNode;
  manager: PluginsManager;
  advanced?: React.ReactNode;
}) {
  const { t } = useTranslation();
  const mobile = useIsMobile();
  const confirm = useConfirm();
  const askCommunity = useCommunityConsent();
  const [state, setState] = useState<RegistriesState | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      setState(await getRegistries());
      setFailure(null);
    } catch (error) {
      setFailure(errorOf(error).message);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const toggle = async (id: string, enabled: boolean) => {
    if (enabled && id === "community" && !(await askCommunity())) return;
    setBusy(id);
    try {
      await setRegistryEnabled(id, enabled);
      await load();
      await manager.refresh();
    } catch (error) {
      toast.error(
        t("plugins.manager.registries.changeFailed", {
          error: errorOf(error).message,
        }),
      );
    } finally {
      setBusy(null);
    }
  };

  const remove = async (id: string, name: string) => {
    const ok = await confirm({
      title: t("plugins.manager.registries.removeTitle", { name }),
      description: t("plugins.manager.registries.removeBody"),
      confirmLabel: t("plugins.manager.registries.remove"),
    });
    if (!ok) return;
    setBusy(id);
    try {
      await removeRegistry(id);
      toast.success(t("plugins.manager.registries.removed", { name }));
      await load();
      await manager.refresh();
    } catch (error) {
      const info = errorOf(error);
      toast.error(
        info.code === "REGISTRY_IN_USE"
          ? t("plugins.manager.registries.inUse", {
              name,
              list: ((info.data.plugins as string[]) ?? []).join(", "),
            })
          : t("plugins.manager.registries.changeFailed", {
              error: info.message,
            }),
      );
    } finally {
      setBusy(null);
    }
  };

  const readOnly = manager.managedByServer || state?.managedByServer;

  const rows: RegistryRow[] = state
    ? [
        {
          ...state.community,
          name: t("plugins.manager.registries.communityName"),
          custom: false,
        },
        ...state.custom.map((entry) => ({ ...entry, custom: true })),
      ]
    : [];

  /** How many plugins it lists, or why it could not be read. */
  const listing = (row: RegistryRow) => {
    const status = manager.registries.find((entry) => entry.id === row.id);
    if (!row.enabled || !status) return { text: "-" };
    return status.error
      ? {
          text: t("plugins.manager.registries.unreachable", {
            error: status.error,
          }),
          bad: true,
        }
      : {
          text: t("plugins.manager.registries.pluginCount", {
            count: status.plugins,
          }),
        };
  };

  const onSwitch = (row: RegistryRow) => (
    <span className="shrink-0" onClick={(event) => event.stopPropagation()}>
      <Switch
        aria-label={row.name}
        checked={row.enabled}
        disabled={readOnly || busy === row.id}
        onCheckedChange={(next) => void toggle(row.id, next)}
      />
    </span>
  );

  const columns: TableColumn<RegistryRow>[] = [
    {
      id: "name",
      header: t("plugins.manager.table.name"),
      width: 200,
      title: (row) => row.name,
      cell: (row) => (
        <div className="flex min-w-0 items-center gap-2">
          <LibraryIcon className="size-icon shrink-0 text-fg-dim" />
          <div className={mobile ? "min-w-0 flex-1" : "min-w-0"}>
            <div className="truncate">{row.name}</div>
            {mobile && (
              <div className="truncate text-small text-fg-dim">
                {row.enabled ? listing(row).text : row.url}
              </div>
            )}
          </div>
          {row.custom && (
            <Badge variant="warn">
              {t("plugins.manager.registries.customBadge")}
            </Badge>
          )}
          {mobile && onSwitch(row)}
        </div>
      ),
    },
    {
      id: "address",
      header: t("plugins.manager.registries.address"),
      fill: true,
      minWidth: 160,
      dim: true,
      mono: true,
      cell: (row) => row.url,
    },
    {
      id: "key",
      header: t("plugins.manager.registries.key"),
      width: 156,
      dim: true,
      mono: true,
      cell: (row) => row.keyId ?? "-",
    },
    {
      id: "plugins",
      header: t("nav.plugins"),
      width: 128,
      title: (row) => listing(row).text,
      cell: (row) => {
        const { text, bad } = listing(row);
        return (
          <span className={bad ? "text-error" : "text-fg-dim"}>{text}</span>
        );
      },
    },
    {
      id: "on",
      header: t("plugins.manager.table.on"),
      width: 56,
      cell: onSwitch,
    },
  ];

  return (
    <>
      <TableLayout
        actions={
          <>
            {views}
            {!readOnly && (
              <AddButton
                label={t("plugins.manager.registries.add")}
                onClick={() => setAdding(true)}
              />
            )}
          </>
        }
        end={
          <>
            <DocsLink core="hostRegistry">
              {t("plugins.manager.registries.hostYourOwn")}
            </DocsLink>
            {tools}
          </>
        }
      >
        {notices}
        {failure !== null && (
          <Notice action={<TryAgain onClick={load} />}>
            {t("plugins.manager.registries.loadFailed", { error: failure })}
          </Notice>
        )}
        <div className="relative min-h-0 flex-1 overflow-y-auto">
          <Table
            className="flex-none"
            columns={
              mobile
                ? columns.slice(0, 1)
                : columns.filter(
                    (column) =>
                      column.id !== "key" || rows.some((row) => row.keyId),
                  )
            }
            rows={rows}
            rowKey={(row) => row.id}
            label={t("plugins.manager.tabs.registries")}
            tall={mobile}
            rowActions={
              !readOnly && rows.some((row) => row.custom)
                ? (row) =>
                    row.custom
                      ? [
                          {
                            id: "remove",
                            label: t("plugins.manager.registries.remove"),
                            icon: <TrashIcon />,
                            danger: true,
                            disabled: busy === row.id,
                            onSelect: () => void remove(row.id, row.name),
                          },
                        ]
                      : []
                : undefined
            }
            state={failure === null && <LoadingState />}
          />
          <div className="flex flex-col gap-3 p-3">
            <p className="text-small text-fg-dim">
              {t("plugins.manager.registries.communityHint")}
            </p>
            {advanced && <AdvancedBlock>{advanced}</AdvancedBlock>}
          </div>
        </div>
      </TableLayout>

      <AddRegistryView
        open={adding}
        onOpenChange={setAdding}
        onAdded={async () => {
          setAdding(false);
          await load();
          await manager.refresh();
        }}
      />
    </>
  );
}

function AddRegistryView({
  open,
  onOpenChange,
  onAdded,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAdded: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const [url, setUrl] = useState("");
  const [preview, setPreview] = useState<RegistryPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);

  useEffect(() => {
    if (!open) {
      setUrl("");
      setPreview(null);
      setError(null);
    }
  }, [open]);

  const check = async () => {
    setWorking(true);
    setError(null);
    setPreview(null);
    try {
      setPreview(await previewRegistry(url.trim()));
    } catch (failure) {
      setError(errorOf(failure).message);
    } finally {
      setWorking(false);
    }
  };

  const add = async () => {
    if (!preview) return;
    setWorking(true);
    setError(null);
    try {
      const added = await addRegistry(preview.url, preview.keyId);
      toast.success(
        t("plugins.manager.registries.added", { name: added.name }),
      );
      await onAdded();
    } catch (failure) {
      const info = errorOf(failure);
      if (info.code === "KEY_MISMATCH") setPreview(null);
      setError(info.message);
    } finally {
      setWorking(false);
    }
  };

  return (
    <InlineView
      open={open}
      onOpenChange={onOpenChange}
      title={t("plugins.manager.registries.addTitle")}
      icon={<LibraryIcon className="size-4" />}
      footer={
        <FormFooter
          onCancel={() => onOpenChange(false)}
          onSave={() => void (preview ? add() : check())}
          saveLabel={
            preview
              ? t("plugins.manager.registries.addConfirm")
              : t("plugins.manager.registries.check")
          }
          saving={working}
          disabled={!url.trim()}
        />
      }
      className="max-w-dialog"
    >
      <>
        <p className="text-small text-fg-dim">
          {t("plugins.manager.registries.addHint")}
        </p>
        <Input
          value={url}
          onChange={(e) => {
            setUrl(e.target.value);
            setPreview(null);
            setError(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && url.trim() && !working) {
              e.preventDefault();
              void (preview ? add() : check());
            }
          }}
          placeholder="https://example.com/termix/index.json"
          aria-label={t("plugins.manager.registries.urlLabel")}
          autoFocus
        />
        {error && <p className="text-small text-error">{error}</p>}
        {preview && (
          <>
            <Card title={preview.name} icon={<LibraryIcon />} flush>
              <Facts
                facts={[
                  {
                    label: t("nav.plugins"),
                    value: t("plugins.manager.registries.pluginCount", {
                      count: preview.plugins,
                    }),
                  },
                  {
                    label: t("plugins.manager.registries.key"),
                    value: preview.keyId,
                    mono: true,
                  },
                ]}
              />
            </Card>
            <p className="text-small text-fg-dim">
              {t("plugins.manager.registries.customWarning")}
            </p>
          </>
        )}
      </>
    </InlineView>
  );
}
