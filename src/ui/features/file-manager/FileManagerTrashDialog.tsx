import { useCallback, useEffect, useState } from "react";
import { TrashIcon, UndoIcon } from "@/components/icons";
import { useTranslation } from "@/app-api";
import { toast } from "sonner";
import { Button } from "@/components/button";
import { InlineView, useConfirm } from "@/components/surface/surface-scope";
import { LoadingState } from "@/components/loading-state";
import {
  emptySSHTrash,
  getSSHTrash,
  permanentlyDeleteSSHTrashItem,
  restoreSSHTrashItem,
  updateSSHTrashRetention,
  type TrashItem,
} from "./api/ssh-file-operations-api";
import { docsUrl } from "@/lib/docs";

import { kit } from "@/components/kit-looks";
export function FileManagerTrashDialog({
  open,
  onOpenChange,
  sessionId,
  onChanged,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sessionId: string | null;
  onChanged: () => void;
}) {
  const { t } = useTranslation();
  const confirm = useConfirm();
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
      <p className="text-small text-fg-dim">
        {t("fileManager.trashDescription", { days: retentionDays })}{" "}
        <a
          href={docsUrl("filesGuideTrash")}
          target="_blank"
          rel="noreferrer"
          className="text-accent hover:underline"
        >
          {t("hosts.docsLink")}
        </a>
      </p>
      {canManageRetention && (
        <div
          className={`flex shrink-0 items-center gap-2 p-2 text-small ${kit.lineBox}`}
        >
          <span className="flex-1">{t("fileManager.trashRetention")}</span>
          <input
            type="number"
            min={1}
            max={3650}
            value={retentionDays}
            onChange={(event) => setRetentionDays(Number(event.target.value))}
            className={`h-control w-short-field px-2 ${kit.content} ${kit.lineBox}`}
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
      )}

      <div className={`min-h-0 flex-1 overflow-y-auto ${kit.lineBox}`}>
        {loading ? (
          <LoadingState label={t("common.loading")} />
        ) : items.length === 0 ? (
          <div className="p-6 text-center text-normal text-fg-dim">
            {t("fileManager.trashEmpty")}
          </div>
        ) : (
          items.map((item) => (
            <div
              key={item.id}
              className={`flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:gap-3 ${kit.lineBottom} ${kit.noLineLast}`}
            >
              <TrashIcon className="size-4 shrink-0 text-fg-dim" />
              <div className="min-w-0 flex-1">
                <div
                  className="truncate text-normal font-strong"
                  title={item.name}
                >
                  {item.name}
                </div>
                <div
                  className="truncate text-small text-fg-dim"
                  title={item.originalPath}
                >
                  {item.originalPath}
                </div>
                <div className="text-small text-fg-dim">
                  {new Date(item.deletedAt).toLocaleString()}
                </div>
              </div>
              <div className="flex shrink-0 gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void restore(item)}
                >
                  <UndoIcon className="mr-1 size-icon" />
                  {t("fileManager.trashRestore")}
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  onClick={() => void remove(item)}
                >
                  {t("fileManager.trashDeletePermanently")}
                </Button>
              </div>
            </div>
          ))
        )}
      </div>

      <div className="flex shrink-0 justify-end">
        <Button
          variant="destructive"
          disabled={items.length === 0}
          onClick={() => void empty()}
        >
          {t("fileManager.trashEmptyAction")}
        </Button>
      </div>
    </InlineView>
  );
}
