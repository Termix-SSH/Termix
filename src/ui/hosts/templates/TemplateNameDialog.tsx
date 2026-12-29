import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/dialog";
import { FormRow } from "@/components/form-row";
import { FormStackContext } from "@/components/form-stack-context";
import { Input } from "@/components/input";
import { hostTemplatesChanged } from "@/lib/change-events";
import { MAX_HOST_TEMPLATE_NAME, templateName } from "@/types/host-templates";

/** Asks for a template's name and saves it. */
export function TemplateNameDialog({
  title,
  description,
  initial,
  saved,
  save,
  onClose,
}: {
  title: string;
  description?: string;
  initial: string;
  /** The toast after saving. */
  saved: string;
  save: (name: string) => Promise<unknown>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(initial.slice(0, MAX_HOST_TEMPLATE_NAME));
  const [saving, setSaving] = useState(false);
  const ready = templateName(name);

  const submit = async () => {
    if (!ready || saving) return;
    setSaving(true);
    try {
      await save(ready);
      hostTemplatesChanged.notify();
      toast.success(saved);
      onClose();
    } catch (error) {
      const status = (error as { response?: { status?: number } }).response
        ?.status;
      toast.error(
        t(status === 409 ? "hostTemplates.full" : "hostTemplates.saveFailed"),
      );
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            // A dialog's events reach the form it was opened from.
            event.stopPropagation();
            void submit();
          }}
        >
          <FormStackContext.Provider value>
            <FormRow label={t("hostTemplates.name")}>
              <Input
                autoFocus
                value={name}
                maxLength={MAX_HOST_TEMPLATE_NAME}
                onChange={(event) => setName(event.target.value)}
              />
            </FormRow>
          </FormStackContext.Provider>
          <DialogFooter>
            <Button type="button" onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button
              type="submit"
              variant="primary"
              busy={saving}
              disabled={!ready}
            >
              {t("common.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
