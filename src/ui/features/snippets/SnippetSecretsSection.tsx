import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  usePluginApi,
  useTranslation,
  type SettingsComponentProps,
} from "@/app-api";
import { Button, AddButton } from "@/components/button";
import { Input } from "@/components/input";
import { PasswordInput } from "@/components/password-input";
import { ErrorLine, FormRow } from "@/components/form-row";
import { KeyIcon, PencilIcon, TrashIcon } from "@/components/icons";
import { Table } from "@/components/table";
import { TableLayout } from "@/components/layouts/layouts";
import { FormPage } from "@/components/form-page";
import { SectionCard } from "@/components/section-card";
import { LoadingState } from "@/components/loading-state";
import { EmptyState } from "@/components/empty-state";
import { useConfirm } from "@/components/surface/surface-hooks.js";
import { isSecretName } from "../../../types/snippets/variables.js";
import { createSnippetsApi, type SnippetSecret } from "./snippets-api";
import { apiErrorMessage } from "@/lib/error-message";

interface Draft {
  id: number | null;
  name: string;
  value: string;
  description: string;
}

const EMPTY: Draft = { id: null, name: "", value: "", description: "" };

/**
 * The user's saved secrets for {{NAME}} in snippets. Values can be set or
 * replaced but are never shown again.
 */
export function SnippetSecretsSection({
  nav,
}: Partial<SettingsComponentProps> & { nav?: React.ReactNode } = {}) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const api = usePluginApi();
  const client = useMemo(() => createSnippetsApi(api), [api]);
  const [secrets, setSecrets] = useState<SnippetSecret[] | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);

  const reload = useCallback(() => {
    void client
      .listSecrets()
      .then(setSecrets)
      .catch(() => setSecrets([]));
  }, [client]);

  useEffect(reload, [reload]);

  const nameValid = draft ? isSecretName(draft.name) : false;
  const valueNeeded = draft?.id === null;
  const canSave =
    !!draft && nameValid && (!valueNeeded || draft.value.length > 0);

  const save = async () => {
    if (!draft || !canSave) return;
    setSaving(true);
    try {
      if (draft.id === null) {
        await client.createSecret({
          name: draft.name,
          value: draft.value,
          description: draft.description || null,
        });
      } else {
        await client.updateSecret(draft.id, {
          name: draft.name,
          description: draft.description || null,
          ...(draft.value ? { value: draft.value } : {}),
        });
      }
      setDraft(null);
      reload();
    } catch (err) {
      toast.error(apiErrorMessage(err, t("secrets.saveFailed")));
    } finally {
      setSaving(false);
    }
  };

  const remove = async (secret: SnippetSecret) => {
    const ok = await confirm({
      title: t("secrets.deleteConfirm", { name: secret.name }),
      confirmLabel: t("secrets.delete"),
      destructive: true,
    });
    if (!ok) return;
    try {
      await client.deleteSecret(secret.id);
      reload();
    } catch (err) {
      toast.error(apiErrorMessage(err, t("secrets.deleteFailed")));
    }
  };

  const editRow = (secret: SnippetSecret) =>
    setDraft({
      id: secret.id,
      name: secret.name,
      value: "",
      description: secret.description ?? "",
    });

  if (draft)
    return (
      <FormPage
        title={t(draft.id === null ? "secrets.add" : "secrets.edit")}
        subPage
        onCancel={() => setDraft(null)}
        actions={
          <Button
            variant="primary"
            busy={saving}
            disabled={!canSave || saving}
            onClick={() => void save()}
          >
            {t("secrets.save")}
          </Button>
        }
        end={
          <Button onClick={() => setDraft(null)}>{t("secrets.cancel")}</Button>
        }
      >
        <SectionCard title={t("secrets.title")} icon={<KeyIcon />}>
          <FormRow label={t("secrets.name")} htmlFor="snippet-secret-name">
            <Input
              id="snippet-secret-name"
              autoFocus
              className="font-mono"
              placeholder={t("secrets.namePlaceholder")}
              value={draft.name}
              onChange={(e) =>
                setDraft({ ...draft, name: e.target.value.toUpperCase() })
              }
            />
            {draft.name && !nameValid && (
              <ErrorLine>{t("secrets.nameInvalid")}</ErrorLine>
            )}
          </FormRow>
          <FormRow label={t("secrets.value")} htmlFor="snippet-secret-value">
            <PasswordInput
              id="snippet-secret-value"
              placeholder={
                draft.id === null
                  ? t("secrets.valuePlaceholder")
                  : t("secrets.valueKeepPlaceholder")
              }
              value={draft.value}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                setDraft({ ...draft, value: e.target.value })
              }
              autoComplete="new-password"
            />
          </FormRow>
          <FormRow
            label={t("secrets.descriptionLabel")}
            htmlFor="snippet-secret-description"
          >
            <Input
              id="snippet-secret-description"
              placeholder={t("secrets.descriptionPlaceholder")}
              value={draft.description}
              onChange={(e) =>
                setDraft({ ...draft, description: e.target.value })
              }
            />
          </FormRow>
        </SectionCard>
      </FormPage>
    );
  return (
    <TableLayout
      actions={
        <>
          {nav}
          <AddButton
            variant="primary"
            onClick={() => setDraft(EMPTY)}
            label={t("secrets.add")}
          />
        </>
      }
    >
      <Table<SnippetSecret>
        label={t("secrets.title")}
        rows={secrets ?? []}
        rowKey={(secret) => String(secret.id)}
        columns={[
          {
            id: "name",
            header: t("secrets.name"),
            cell: (secret) => (
              <span className="font-mono">{`{{${secret.name}}}`}</span>
            ),
            sortValue: (secret) => secret.name,
          },
          {
            id: "description",
            header: t("secrets.descriptionLabel"),
            cell: (secret) => secret.description ?? "",
          },
        ]}
        onRowOpen={editRow}
        rowActions={(secret) => [
          {
            id: "edit",
            label: t("secrets.edit"),
            icon: <PencilIcon />,
            onSelect: () => editRow(secret),
          },
          {
            id: "delete",
            label: t("secrets.delete"),
            icon: <TrashIcon />,
            danger: true,
            onSelect: () => void remove(secret),
          },
        ]}
        state={
          secrets ? (
            <EmptyState
              icon={KeyIcon}
              title={t("secrets.empty")}
              hint={t("secrets.description", { example: "{{NAME}}" })}
            />
          ) : (
            <LoadingState />
          )
        }
      />
    </TableLayout>
  );
}
