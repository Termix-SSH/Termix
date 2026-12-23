import "@/i18n/parts/trash";
import { t } from "i18next";
import { toast } from "sonner";
import {
  getTrash,
  restoreTrash,
  type TrashArea,
  type TrashNote,
} from "@/api/trash-api";
import type { ConfirmOptions } from "@/components/surface/surface-scope";
import { credentialsChanged, hostsChanged } from "@/lib/change-events";

export type Confirm = (options: ConfirmOptions) => Promise<boolean>;

/** Long enough to notice a wrong delete. */
const UNDO_MS = 12_000;

/** What an open list has to load again. A credential gives hosts a login. */
export function trashChanged(area: TrashArea): void {
  hostsChanged.notify();
  if (area === "credentials") credentialsChanged.notify();
}

/** Says what came back different, once for each reason. */
export function reportRestore(
  names: string[],
  failed: number,
  notes: Set<TrashNote>,
): void {
  const description = [...notes]
    .map((note) => t(`trash.note.${note}`))
    .join(" ");
  if (names.length > 0) {
    const title =
      names.length === 1
        ? t("trash.restoredOne", { name: names[0] })
        : t("trash.restored", { count: names.length });
    if (description) toast.warning(title, { description, duration: 15_000 });
    else toast.success(title);
  }
  if (failed > 0) toast.error(t("trash.restoreFailed", { count: failed }));
}

/** Last deleted first, so hosts that belong together find each other. */
export async function restoreItems(
  area: TrashArea,
  ids: number[],
): Promise<void> {
  const names: string[] = [];
  const notes = new Set<TrashNote>();
  let failed = 0;
  for (const id of [...ids].reverse()) {
    try {
      const result = await restoreTrash(area, id);
      names.push(result.name);
      for (const note of result.notes) notes.add(note);
    } catch {
      failed += 1;
    }
  }
  trashChanged(area);
  reportRestore(names, failed, notes);
}

/**
 * Asks first. Null is no, otherwise whether to skip the trash. username is set
 * when an admin deletes for someone else: it lands in that person's trash.
 */
export async function askDelete(
  confirm: Confirm,
  area: TrashArea,
  title: string,
  username?: string,
): Promise<{ forGood: boolean } | null> {
  const days = await getTrash(area).then(
    (answer) => answer.days,
    () => null,
  );
  let forGood = false;
  const ok = await confirm(
    days === null || days === 0
      ? { title, description: t("trash.gone") }
      : {
          title,
          description: username
            ? t("trash.userKept", { count: days, username })
            : t("trash.kept", { count: days }),
          confirmLabel: t("trash.move"),
          checkbox: {
            label: t("trash.forGood"),
            onChange: (checked) => {
              forGood = checked;
            },
            checkedDescription: t("trash.gone"),
            checkedConfirmLabel: t("trash.forGood"),
          },
        },
  );
  return ok ? { forGood } : null;
}

export interface DeleteRequest<T> {
  confirm: Confirm;
  area: TrashArea;
  title: string;
  items: T[];
  /** Answers with the server's word on where the item went. */
  remove: (
    item: T,
    options: { forGood: boolean },
  ) => Promise<{ trashId?: number | null }>;
  /** Says it is deleted, for the toast. */
  done: (count: number) => string;
  failed: (count: number) => string;
}

/** Deletes with a question before and Undo after. Answers whether it ran. */
export async function runDelete<T>(
  request: DeleteRequest<T>,
): Promise<boolean> {
  const { confirm, area, title, items, remove } = request;
  if (items.length === 0) return false;
  const answer = await askDelete(confirm, area, title);
  if (!answer) return false;
  const trashed: number[] = [];
  let failed = 0;
  for (const item of items) {
    try {
      const { trashId } = await remove(item, answer);
      if (trashId) trashed.push(trashId);
    } catch {
      failed += 1;
    }
  }
  trashChanged(area);
  if (items.length > failed) {
    toast.success(
      request.done(items.length - failed),
      trashed.length > 0
        ? {
            duration: UNDO_MS,
            action: {
              label: t("trash.undo"),
              onClick: () => void restoreItems(area, trashed),
            },
          }
        : undefined,
    );
  }
  if (failed > 0) toast.error(request.failed(failed));
  return true;
}
