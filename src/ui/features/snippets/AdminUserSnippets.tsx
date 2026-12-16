import { useCallback, useEffect, useState } from "react";
import {
  PencilIcon,
  PlusIcon,
  SyncIcon,
  TerminalIcon,
  TrashIcon,
} from "@/components/icons";
import { toast } from "sonner";
import { usePluginApi, useTranslation, type PluginApiClient } from "@/app-api";
import { Button, IconButton } from "@/components/button";
import { ActionRow, Pane } from "@/components/pane";
import { FormFooter, ListRow, ListRowAction } from "@/components/list-kit";
import { Input } from "@/components/input";
import { Textarea } from "@/components/textarea";
import { useConfirm } from "@/components/surface/surface-scope";

// Core's admin routes act on another user's data when this header names them.
const ADMIN_TARGET_USER_HEADER = "X-Admin-Target-User";

export function adminOptions(targetUserId: string) {
  return { headers: { [ADMIN_TARGET_USER_HEADER]: targetUserId } };
}

interface ManagedSnippet {
  id: number;
  name: string;
  content: string;
  folder?: string | null;
}

function mapSnippets(res: unknown): ManagedSnippet[] {
  const list = Array.isArray(res)
    ? res
    : ((res as { snippets?: unknown[] })?.snippets ?? []);
  return (list as Record<string, unknown>[]).map((s) => ({
    id: Number(s.id),
    name: String(s.name ?? ""),
    content: String(s.content ?? ""),
    folder: (s.folder as string | null) ?? null,
  }));
}

function errorMessage(error: unknown, fallback: string): string {
  return (
    (error as { response?: { data?: { error?: string } } })?.response?.data
      ?.error || fallback
  );
}

async function load(api: PluginApiClient, userId: string) {
  return mapSnippets((await api.get("/", adminOptions(userId))).data);
}

/** The Snippets tab of the admin "manage user" panel. */
export function AdminUserSnippets({
  user,
}: {
  user: { id: string; username: string };
}) {
  const { t } = useTranslation();
  const api = usePluginApi();
  const confirm = useConfirm();
  const [snippets, setSnippets] = useState<ManagedSnippet[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<ManagedSnippet | "new" | null>(null);
  const [form, setForm] = useState({ name: "", content: "", folder: "" });
  const [saving, setSaving] = useState(false);

  const reload = useCallback(() => {
    setLoading(true);
    load(api, user.id)
      .then(setSnippets)
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [api, user.id]);

  useEffect(() => {
    reload();
  }, [reload]);

  async function save() {
    if (!form.name.trim() || !form.content.trim()) {
      toast.error(t("admin.requiredFields"));
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name: form.name.trim(),
        content: form.content,
        folder: form.folder.trim() || null,
      };
      if (editing && editing !== "new") {
        await api.put(`/${editing.id}`, payload, adminOptions(user.id));
      } else {
        await api.post("/", payload, adminOptions(user.id));
      }
      setEditing(null);
      reload();
      toast.success(t("admin.saved"));
    } catch (error) {
      toast.error(errorMessage(error, t("admin.saveFailed")));
    } finally {
      setSaving(false);
    }
  }

  function remove(snippet: ManagedSnippet) {
    confirm({
      title: t("admin.deleteConfirm", {
        name: snippet.name,
        username: user.username,
      }),
    }).then((ok) => {
      if (ok)
        void (async () => {
          try {
            await api.delete(`/${snippet.id}`, adminOptions(user.id));
            setSnippets((prev) => prev.filter((s) => s.id !== snippet.id));
            toast.success(t("admin.deleted"));
          } catch (error) {
            toast.error(errorMessage(error, t("admin.deleteFailed")));
          }
        })();
      return ok;
    });
  }

  return (
    <div className="flex flex-col">
      <ActionRow
        className="px-0"
        end={
          <>
            <span className="text-small text-fg-dim">
              {t("admin.count", { count: snippets.length })}
            </span>
            <IconButton label={t("admin.reload")} onClick={reload}>
              <SyncIcon />
            </IconButton>
          </>
        }
      >
        <Button
          variant="primary"
          onClick={() => {
            setForm({ name: "", content: "", folder: "" });
            setEditing("new");
          }}
        >
          <PlusIcon />
          {t("admin.add")}
        </Button>
      </ActionRow>
      {editing && (
        <Pane edge="top" className="flex flex-col gap-2 py-3">
          <Input
            placeholder={t("admin.namePlaceholder")}
            value={form.name}
            onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
          />
          <Textarea
            rows={4}
            placeholder={t("admin.contentPlaceholder")}
            value={form.content}
            onChange={(e) =>
              setForm((p) => ({ ...p, content: e.target.value }))
            }
            className="resize-none font-mono text-small"
          />
          <Input
            placeholder={t("admin.folderPlaceholder")}
            value={form.folder}
            onChange={(e) => setForm((p) => ({ ...p, folder: e.target.value }))}
          />
          <FormFooter
            saving={saving}
            onCancel={() => setEditing(null)}
            onSave={save}
            saveLabel={t("admin.save")}
          />
        </Pane>
      )}
      {!loading && snippets.length === 0 && !editing && (
        <span className="text-small text-fg-dim py-3">{t("admin.empty")}</span>
      )}
      {snippets.map((snippet, index) => (
        <ListRow
          key={snippet.id}
          stripe={index}
          icon={<TerminalIcon />}
          title={snippet.name}
          meta={<span className="font-mono">{snippet.content}</span>}
          actions={
            <>
              <ListRowAction
                label={t("editSnippetTitle")}
                onClick={() => {
                  setForm({
                    name: snippet.name,
                    content: snippet.content,
                    folder: snippet.folder ?? "",
                  });
                  setEditing(snippet);
                }}
              >
                <PencilIcon />
              </ListRowAction>
              <ListRowAction
                label={t("deleteSnippet")}
                tone="destructive"
                onClick={() => remove(snippet)}
              >
                <TrashIcon />
              </ListRowAction>
            </>
          }
        />
      ))}
    </div>
  );
}
