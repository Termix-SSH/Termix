import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import { Checkbox } from "@/components/checkbox";
import { FormFooter } from "@/components/form-row";
import { LinkIcon } from "@/components/icons";
import { Input } from "@/components/input";
import { Label } from "@/components/label";
import { InlineView } from "@/components/surface/surface-scope";
import { createLink, editLink, readLink, refusalOf } from "../api/tools-api";

/** A new link in a folder, or where an existing one points. */
export interface LinkRequest {
  /** The link being changed. Absent for a new one. */
  path?: string;
  folder?: string;
  name?: string;
  target?: string;
}

export default function LinkDialog({
  request,
  sessionId,
  onClose,
  onSaved,
}: {
  request: LinkRequest;
  sessionId: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const editing = request.path !== undefined;
  const [name, setName] = useState(request.name ?? "");
  const [target, setTarget] = useState(request.target ?? "");
  const [relative, setRelative] = useState(false);
  const [broken, setBroken] = useState(false);
  const [loading, setLoading] = useState(editing);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (request.path === undefined) return;
    let cancelled = false;
    readLink(sessionId, request.path)
      .then((link) => {
        if (cancelled) return;
        setTarget(link.target);
        setRelative(!link.target.startsWith("/"));
        setBroken(link.broken);
        setLoading(false);
      })
      .catch(() => {
        if (!cancelled) {
          toast.error(t("fileManager.links.readFailed"));
          onClose();
        }
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reads the link once per path, not on every parent render
  }, [sessionId, request.path]);

  const nameProblem =
    !editing && (name.includes("/") || name === "." || name === "..");
  const incomplete = !target || (!editing && !name) || nameProblem || loading;

  const save = async () => {
    if (incomplete) return;
    setSaving(true);
    try {
      if (request.path !== undefined) {
        await editLink(sessionId, { path: request.path, target, relative });
      } else {
        await createLink(sessionId, {
          folder: request.folder ?? "/",
          name,
          target,
          relative,
        });
      }
      toast.success(t("fileManager.links.saved"));
      onSaved();
      onClose();
    } catch (error) {
      const status = (error as { response?: { status?: number } }).response
        ?.status;
      toast.error(
        !editing && status === 409
          ? t("fileManager.links.exists")
          : (refusalOf(error).reason ?? t("fileManager.links.writeFailed")),
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <InlineView
      open
      onOpenChange={(open) => !open && onClose()}
      icon={<LinkIcon className="size-icon" />}
      title={
        editing
          ? t("fileManager.links.editTitle")
          : t("fileManager.links.createTitle")
      }
      footer={
        <FormFooter
          onCancel={onClose}
          saveType="submit"
          form="file-link"
          saving={saving}
          disabled={incomplete}
        />
      }
    >
      <form
        id="file-link"
        className="flex flex-col gap-3 py-3"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        {editing ? (
          <p className="break-all font-mono text-small text-fg-dim">
            {request.path}
          </p>
        ) : (
          <div className="flex flex-col gap-1">
            <Label htmlFor="link-name">{t("fileManager.links.name")}</Label>
            <Input
              id="link-name"
              autoFocus
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
        )}
        <div className="flex flex-col gap-1">
          <Label htmlFor="link-target">{t("fileManager.linkTarget")}</Label>
          <Input
            id="link-target"
            value={target}
            disabled={loading}
            className="font-mono"
            onChange={(event) => {
              setTarget(event.target.value);
              setBroken(false);
            }}
          />
          {broken && (
            <p className="text-small text-warn">
              {t("fileManager.links.broken")}
            </p>
          )}
        </div>
        <label className="flex items-center gap-2 text-normal">
          <Checkbox
            checked={relative}
            onCheckedChange={(checked) => setRelative(checked === true)}
          />
          {t("fileManager.links.relative")}
        </label>
      </form>
    </InlineView>
  );
}
