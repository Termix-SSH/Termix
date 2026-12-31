import { formatDateTime } from "@/lib/format";
import { SectionCard } from "@/components/section-card";
import { FormRow } from "@/components/form-row";
import { Input } from "@/components/input";
import { useCallback, useEffect, useState } from "react";
import { FileIcon, TrashIcon, UndoIcon } from "@/components/icons";
import { useTranslation } from "@/app-api";
import { toast } from "sonner";
import { Button } from "@/components/button";
import { InlineView } from "@/components/surface/surface-scope";
import { useCarefulConfirm } from "@/components/surface/careful-confirm";
import type { HostId } from "@/lib/careful-hosts";
import { LoadingState } from "@/components/loading-state";
import {
  emptySSHTrash,
  getSSHTrash,
  permanentlyDeleteSSHTrashItem,
  restoreSSHTrashItem,
  updateSSHTrashRetention,
  type TrashItem,
} from "./api/ssh-file-operations-api";

import { List, ListRow } from "@/components/list";
import { kit } from "@/components/kit-looks";
import { EmptyState } from "@/components/empty-state";
export function FileManagerTrashDialog({
  open,
  onOpenChange,
  sessionId,
  host,
  onChanged,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sessionId: string | null;
  host?: { id: HostId } | null;
  onChanged: () => void;
}) {
  const { t } = useTranslation();
  const { confirm } = useCarefulConfirm(host?.id);
  const [items, setItems] = useState<TrashItem[]>([]);
  const [retentionDays, setRetentionDays] = useState(7);
  const [canManageRetention, setCanManageRetention] = useState(false);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    if (!sessionId) return;
    setLoading(true);
    try {
      const result = await getSSHTrash(sessionId);
      setItems(result.items);
      setRetentionDays(result.retentionDays);
      setCanManageRetention(result.canManageRetention);
    } catch {
      toast.error(t("fileManager.trashLoadFailed"));
    } finally {
      setLoading(false);
    }
  }, [sessionId, t]);

  useEffect(() => {
    if (open) void load();
  }, [load, open]);

  async function restore(item: TrashItem) {
    if (!sessionId) return;
    try {
      await restoreSSHTrashItem(sessionId, item.id);
      setItems((current) => current.filter((entry) => entry.id !== item.id));
      onChanged();
      toast.success(t("fileManager.trashRestored", { name: item.name }));
    } catch {
      toast.error(t("fileManager.trashRestoreFailed"));
    }
  }

  async function remove(item: TrashItem) {
    if (!sessionId) return;
    if (
      !(await confirm({
        title: t("fileManager.trashDeleteConfirm", { name: item.name }),
      }))
    )
      return;
    try {
      await permanentlyDeleteSSHTrashItem(sessionId, item.id);
      setItems((current) => current.filter((entry) => entry.id !== item.id));
      toast.success(
        t("fileManager.trashPermanentlyDeleted", { name: item.name }),
      );
    } catch {
      toast.error(t("fileManager.trashDeleteFailed"));
    }
  }

  async function empty() {
    if (!sessionId || items.length === 0) return;
    if (!(await confirm({ title: t("fileManager.trashEmptyConfirm") }))) return;
    try {
      await emptySSHTrash(sessionId);
      setItems([]);
      toast.success(t("fileManager.trashEmptied"));
    } catch {
      toast.error(t("fileManager.trashDeleteFailed"));
    }
  }

  return (
    <InlineView
      open={open}
      onOpenChange={onOpenChange}
      title={t("fileManager.trash")}
    >
      <SectionCard
        title={t("fileManager.trash")}
        help={{ core: "filesGuideTrash" }}
      >
        <p className="text-small text-fg-dim">
          {t("fileManager.trashDescription", {
            days: retentionDays,
            count: retentionDays,
          })}{" "}
        </p>
        {canManageRetention && (
          <FormRow
            label={t("fileManager.trashRetention")}
            htmlFor="trash-retention"
          >
            <div className="flex items-center gap-2">
              <Input
                id="trash-retention"
                type="number"
                min={1}
                max={3650}
                value={retentionDays}
                onChange={(event) =>
                  setRetentionDays(Number(event.target.value))
                }
                className="w-short-field"
              />
              <Button
                size="sm"
                variant="outline"
                onClick={async () => {
                  if (!sessionId || retentionDays < 1 || retentionDays > 3650)
                    return;
                  try {
                    await updateSSHTrashRetention(sessionId, retentionDays);
                    toast.success(t("fileManager.trashRetentionSaved"));
                  } catch {
                    toast.error(t("fileManager.trashRetentionFailed"));
                  }
                }}
              >
                {t("common.save")}
              </Button>
            </div>
          </FormRow>
        )}

        <List
          label={t("fileManager.trash")}
          className={kit.field}
          empty={
            loading ? (
              <LoadingState />
            ) : (
              <EmptyState
                icon={TrashIcon}
                title={t("fileManager.trashEmpty")}
              />
            )
          }
        >
          {items.map((item) => (
            <ListRow
              key={item.id}
              className="h-auto min-h-row py-2 pointer-coarse:h-auto pointer-coarse:min-h-touch"
              icon={<FileIcon />}
              title={
                <>
                  <span className="block truncate" title={item.name}>
                    {item.name}
                  </span>
                  <span className="flex flex-wrap gap-x-3 text-small text-fg-dim">
                    <span
                      className="truncate font-mono"
                      title={item.originalPath}
                    >
                      {item.originalPath}
                    </span>
                    <time
                      dateTime={item.deletedAt}
                      title={t("fileManager.trashDeletedAt")}
                    >
                      {formatDateTime(item.deletedAt)}
                    </time>
                  </span>
                </>
              }
              actions={
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => void restore(item)}
                >
                  <UndoIcon />
                  {t("fileManager.trashRestore")}
                </Button>
              }
              menu={[
                {
                  id: "restore",
                  label: t("fileManager.trashRestore"),
                  icon: <UndoIcon />,
                  onSelect: () => void restore(item),
                },
                {
                  id: "delete",
                  label: t("fileManager.trashDeletePermanently"),
                  icon: <TrashIcon />,
                  danger: true,
                  onSelect: () => void remove(item),
                },
              ]}
            />
          ))}
        </List>

        <div className="flex shrink-0 justify-end">
          <Button
            variant="destructive"
            disabled={items.length === 0}
            onClick={() => void empty()}
          >
            {t("fileManager.trashEmptyAction")}
          </Button>
        </div>
      </SectionCard>
    </InlineView>
  );
}
