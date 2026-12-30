import { credentialsChanged } from "@/lib/change-events";
import { lazy, Suspense, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/button";
import { FormPage } from "@/components/form-page";
import { ErrorLine } from "@/components/form-row";
import { SectionCard, SectionColumns } from "@/components/section-card";
import { isElectron } from "@/lib/electron";
import {
  createCredential,
  duplicateCredential,
  updateCredential,
} from "@/api/credentials-api";
import {
  adminCreateUserCredential,
  adminUpdateUserCredential,
} from "@/api/admin-user-data-api";
import { useHostPolicy } from "@/hosts/use-host-policy";
import type { Credential, Host } from "@/types/ui-types";
import { saveMerged } from "@/edit-conflict/save";
import { useConflict } from "@/edit-conflict/use-conflict";
import { mapCredentials } from "@/sidebar/HostManagerData";
import {
  CREDENTIAL_LABELS,
  credentialEditOf,
  credentialEditShape,
  credentialPartText,
  type CredentialEdit,
} from "./credential-edit-shape";
import { credentialPayload } from "./credential-form-data";
import {
  GeneralSection,
  KeySection,
  SignInSection,
} from "./CredentialFormSections";
import { DeployKeyRow } from "./DeployKeyRow";
import { useCredentialForm } from "./use-credential-form";
import type { CredentialHealth } from "@/types/credential-health";

type Part = keyof typeof CREDENTIAL_LABELS;

const EditConflictView = lazy(() =>
  import("@/edit-conflict/EditConflictView").then((module) => ({
    default: module.EditConflictView<CredentialEdit>,
  })),
);

export interface CredentialFormProps {
  credential: Credential | null;
  folders: string[];
  hosts: Host[];
  adminTargetUserId?: string;
  /** Set when opened from a host's login: offers Save as new for it. */
  forHost?: Host | null;
  /** What the server found wrong with this one, such as a reused password. */
  health?: CredentialHealth[string];
  onDirtyChange?: (dirty: boolean) => void;
  /** Opened over the list in the same tab: Escape and back cancel. */
  subPage?: boolean;
  title?: string;
  onDone: (
    saved: Record<string, unknown> | null,
    options?: { savedAsNew?: boolean },
  ) => void;
}

type Saved = { saved: Record<string, unknown>; taken: string[] };

/** Null when the person left the question about another save open. */
function sendEdit(
  credential: Credential,
  mine: CredentialEdit,
  adminTargetUserId: string | undefined,
  ask: ReturnType<typeof useConflict<CredentialEdit>>["ask"],
): Promise<Saved | null> {
  return saveMerged<CredentialEdit, Record<string, unknown>>({
    shape: credentialEditShape,
    base: credentialEditOf(credential),
    mine,
    version: credential.editVersion,
    send: (edit, editVersion) => {
      const body = {
        ...credentialPayload(edit.form, edit.stored, false),
        editVersion,
      };
      const id = Number(credential.id);
      return adminTargetUserId
        ? adminUpdateUserCredential(adminTargetUserId, id, body)
        : updateCredential(id, body);
    },
    read: (current) => ({
      value: credentialEditOf(mapCredentials([current])[0]),
      version: current.editVersion,
    }),
    ask,
  });
}

/** Add or edit one credential, in the same form look as a host. */
export function CredentialForm({
  credential,
  folders,
  hosts,
  adminTargetUserId,
  forHost,
  health,
  onDirtyChange,
  subPage = false,
  title,
  onDone,
}: CredentialFormProps) {
  const { t } = useTranslation();
  const policy = useHostPolicy();
  const model = useCredentialForm(credential, onDirtyChange);
  const { values, kept, stored, errors, isNew, touched } = model;
  const { ask, question } = useConflict<CredentialEdit>();
  const [saving, setSaving] = useState<"save" | "new" | null>(null);

  const send = async (asNew: boolean): Promise<Saved | null> => {
    const data = credentialPayload(values, kept, isNew || asNew);
    if (credential && !asNew) {
      return sendEdit(
        credential,
        { form: values, stored: kept },
        adminTargetUserId,
        ask,
      );
    }
    const saved = credential
      ? await duplicateCredential(Number(credential.id), data)
      : adminTargetUserId
        ? await adminCreateUserCredential(adminTargetUserId, data)
        : await createCredential(data);
    return { saved, taken: [] };
  };

  const savedText = (asNew: boolean) => {
    if (asNew) return "hosts.credentialSavedAsNew";
    return credential ? "hosts.credentialUpdated" : "hosts.credentialCreated";
  };

  const save = async (asNew: boolean) => {
    model.setTouched(true);
    if (model.hasErrors || saving) return;
    setSaving(asNew ? "new" : "save");
    try {
      const result = await send(asNew);
      if (!result) return;
      const { saved, taken } = result;
      toast.success(t(savedText(asNew)), {
        description:
          taken.length > 0
            ? t("editConflict.merged", {
                fields: taken
                  .map((part) => t(CREDENTIAL_LABELS[part as Part]))
                  .join(", "),
              })
            : undefined,
      });
      if (!adminTargetUserId) {
        credentialsChanged.notify();
      }
      onDirtyChange?.(false);
      onDone(saved, { savedAsNew: asNew });
    } catch (error) {
      const message = error instanceof Error ? error.message : null;
      toast.error(message || t("hosts.failedToSaveCredential"));
    } finally {
      setSaving(null);
    }
  };

  const errorCount = [errors.name, errors.secret].filter(Boolean).length;

  return (
    <FormPage
      title={
        title ??
        (credential
          ? t("credentials.editTitle", { name: credential.name })
          : t("credentials.addCredential"))
      }
      subPage={subPage}
      onCancel={() => onDone(null)}
      actions={
        <>
          <Button
            variant="primary"
            busy={saving === "save"}
            disabled={!!saving}
            onClick={() => void save(false)}
          >
            {t("common.save")}
          </Button>
          {forHost && credential && !adminTargetUserId && (
            <Button
              busy={saving === "new"}
              disabled={!!saving}
              title={t("hosts.saveCredentialAsNewDesc")}
              onClick={() => void save(true)}
            >
              {t("hosts.saveCredentialAsNewBtn")}
            </Button>
          )}
        </>
      }
      status={
        touched &&
        errorCount > 0 && (
          <ErrorLine>
            {t("hostEditor.fixErrors", { count: errorCount })}
          </ErrorLine>
        )
      }
      end={
        <Button
          variant="ghost"
          disabled={!!saving}
          onClick={() => onDone(null)}
        >
          {t("common.cancel")}
        </Button>
      }
    >
      {policy.credentialStorage === false && (
        <p className="text-normal text-fg-dim">
          {t("admin.credentialStorageOff")}
        </p>
      )}
      <SectionColumns
        side={
          <>
            <GeneralSection
              model={model}
              folders={folders}
              canStayOnDevice={isNew && !adminTargetUserId && isElectron()}
            />
            {credential && stored.hasKey && !adminTargetUserId && (
              <SectionCard title={t("credentials.deployTitle")}>
                <DeployKeyRow credentialId={credential.id} hosts={hosts} />
              </SectionCard>
            )}
          </>
        }
      >
        <SignInSection model={model} credential={credential} health={health} />
        {(!model.secret || model.secretUse === "key") && (
          <KeySection model={model} />
        )}
      </SectionColumns>
      {question && (
        <Suspense fallback={null}>
          <EditConflictView
            question={question}
            label={(part) => t(CREDENTIAL_LABELS[part])}
            text={(edit, part) => credentialPartText(t, edit, part)}
            mono={["certPublicKey"]}
          />
        </Suspense>
      )}
    </FormPage>
  );
}
