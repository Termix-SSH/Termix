import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  deleteHostTemplate,
  renameHostTemplate,
} from "@/api/host-templates-api";
import { Button } from "@/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import { FormRow } from "@/components/form-row";
import {
  AlertIcon,
  ChevronDownIcon,
  PencilIcon,
  TrashIcon,
} from "@/components/icons";
import { useConfirm } from "@/components/surface/surface-hooks";
import type { HostFormState } from "@/hosts/editor/use-host-form";
import { hostTemplatesChanged } from "@/lib/change-events";
import type { MissingTemplateLink } from "@/types/host-templates";
import { TemplateNameDialog } from "./TemplateNameDialog";
import { useHostTemplates } from "./use-host-templates";

const MISSING: Record<MissingTemplateLink, string> = {
  credential: "hostTemplates.missingCredential",
  jumpHosts: "hostTemplates.missingJumpHosts",
  parentHost: "hostTemplates.missingParentHost",
};

/** What a new host starts from. Shows only when there is a template. */
export function StartFromTemplate({
  state,
}: {
  state: Pick<HostFormState, "template" | "pickTemplate" | "forgetTemplate">;
}) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const id = useId();
  const templates = useHostTemplates();
  const [renaming, setRenaming] = useState(false);
  const { template: picked, pickTemplate, forgetTemplate } = state;
  if (templates.length === 0 && !picked) return null;
  const name =
    templates.find((item) => item.id === picked?.id)?.name ?? picked?.name;

  const remove = async () => {
    if (!picked) return;
    const ok = await confirm({
      title: t("hostTemplates.deleteTitle", { name }),
      description: t("hostTemplates.deleteDescription"),
      confirmLabel: t("common.delete"),
    });
    if (!ok) return;
    try {
      await deleteHostTemplate(picked.id);
      forgetTemplate();
      hostTemplatesChanged.notify();
    } catch {
      toast.error(t("hostTemplates.deleteFailed"));
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <FormRow
        label={t("hostTemplates.startFrom")}
        htmlFor={id}
        hint={t("hostTemplates.hint")}
      >
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button id={id} className="self-start">
              <span className="max-w-side-list truncate">
                {name ?? t("hostTemplates.empty")}
              </span>
              <ChevronDownIcon className="size-icon shrink-0" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="max-w-side-list">
            <DropdownMenuRadioGroup
              value={String(picked?.id ?? "")}
              onValueChange={(value) =>
                pickTemplate(
                  templates.find((item) => String(item.id) === value) ?? null,
                )
              }
            >
              <DropdownMenuRadioItem value="">
                {t("hostTemplates.empty")}
              </DropdownMenuRadioItem>
              {templates.map((item) => (
                <DropdownMenuRadioItem key={item.id} value={String(item.id)}>
                  <span className="min-w-0 truncate">{item.name}</span>
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
            {picked && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => setRenaming(true)}>
                  <PencilIcon className="size-icon me-2" />
                  {t("hostTemplates.rename")}
                </DropdownMenuItem>
                <DropdownMenuItem
                  className="text-error focus:text-error"
                  onClick={() => void remove()}
                >
                  <TrashIcon className="size-icon me-2" />
                  {t("hostTemplates.delete")}
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </FormRow>
      {picked?.missing.map((link) => (
        <p
          key={link}
          role="status"
          className="flex items-start gap-2 text-normal text-warn"
        >
          <AlertIcon className="size-icon shrink-0" />
          <span className="min-w-0">{t(MISSING[link])}</span>
        </p>
      ))}
      {picked && renaming && (
        <TemplateNameDialog
          title={t("hostTemplates.rename")}
          initial={name ?? ""}
          saved={t("hostTemplates.renamed")}
          save={(next) => renameHostTemplate(picked.id, next)}
          onClose={() => setRenaming(false)}
        />
      )}
    </div>
  );
}
