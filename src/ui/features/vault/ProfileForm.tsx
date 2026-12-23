import { useId, useState } from "react";
import { toast } from "sonner";
import { usePermission, usePluginApi, useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { FormPage } from "@/components/form-page";
import { ErrorLine, FormRow } from "@/components/form-row";
import { Input } from "@/components/input";
import { SectionCard, SectionColumns } from "@/components/section-card";
import { Select } from "@/components/select";
import { Switch } from "@/components/switch";
import {
  PROFILES_CHANGED_EVENT,
  SIGNER_KINDS,
  type CertificateProfile,
  type SignerKind,
} from "./types";
import { apiErrorMessage } from "@/lib/error-message";

const ADDRESS_PLACEHOLDER: Record<SignerKind, string> = {
  vault: "https://vault:8200",
  openbao: "https://openbao:8200",
  "step-ca": "https://ca.internal:9000",
};

const KEY_TYPES = [
  { value: "ssh-ed25519", label: "Ed25519" },
  { value: "ecdsa-sha2-nistp256", label: "ECDSA P-256" },
  { value: "ssh-rsa", label: "RSA 4096" },
];

type Form = {
  name: string;
  provider: SignerKind;
  vaultAddr: string;
  vaultNamespace: string;
  oidcMount: string;
  oidcRole: string;
  sshMount: string;
  sshRole: string;
  validPrincipals: string;
  keyType: string;
  fingerprint: string;
  provisioner: string;
  requireUsernamePrincipal: boolean;
  shared: boolean;
};

type TextKey = {
  [K in keyof Form]: Form[K] extends string ? K : never;
}[keyof Form];

function toForm(profile: CertificateProfile | null): Form {
  return {
    name: profile?.name ?? "",
    provider: profile?.provider ?? "vault",
    vaultAddr: profile?.vaultAddr ?? "",
    vaultNamespace: profile?.vaultNamespace ?? "",
    oidcMount: profile ? (profile.oidcMount ?? "") : "oidc",
    oidcRole: profile?.oidcRole ?? "",
    sshMount: profile ? (profile.sshMount ?? "") : "ssh-client-signer",
    sshRole: profile?.sshRole ?? "",
    validPrincipals: profile?.validPrincipals ?? "",
    keyType: profile?.keyType ?? "ssh-ed25519",
    fingerprint: profile?.fingerprint ?? "",
    provisioner: profile?.provisioner ?? "",
    requireUsernamePrincipal: profile?.requireUsernamePrincipal ?? true,
    shared: profile?.shared ?? false,
  };
}

const blank = (value: string) => value.trim() || null;

/** The body POST and PUT /profiles take; a step-ca one has no signer roles. */
export function profilePayload(form: Form, canShare: boolean) {
  const stepCa = form.provider === "step-ca";
  const signer = (value: string) => (stepCa ? null : blank(value));
  return {
    name: form.name.trim(),
    provider: form.provider,
    vaultAddr: form.vaultAddr.trim(),
    vaultNamespace: signer(form.vaultNamespace),
    oidcMount: signer(form.oidcMount),
    oidcRole: signer(form.oidcRole),
    sshMount: signer(form.sshMount),
    sshRole: stepCa ? "" : form.sshRole.trim(),
    validPrincipals: signer(form.validPrincipals),
    keyType: signer(form.keyType),
    fingerprint: stepCa ? blank(form.fingerprint) : null,
    provisioner: stepCa ? blank(form.provisioner) : null,
    requireUsernamePrincipal: form.requireUsernamePrincipal,
    ...(canShare ? { shared: form.shared } : {}),
  };
}

function missingFields(form: Form): (keyof Form)[] {
  const required: TextKey[] =
    form.provider === "step-ca"
      ? ["name", "vaultAddr", "fingerprint", "provisioner"]
      : ["name", "vaultAddr", "sshRole"];
  return required.filter((key) => !String(form[key]).trim());
}

/** Add or edit one certificate profile. */
export function ProfileForm({
  profile,
  onDone,
}: {
  profile: CertificateProfile | null;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const api = usePluginApi();
  const canShare = usePermission("share");
  const ids = useId();
  const [form, setForm] = useState<Form>(() => toForm(profile));
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const stepCa = form.provider === "step-ca";
  const missing = missingFields(form);

  const set = <K extends keyof Form>(key: K, value: Form[K]) =>
    setForm((current) => ({ ...current, [key]: value }));

  const save = async () => {
    setTouched(true);
    if (missing.length > 0 || saving) return;
    setSaving(true);
    try {
      const payload = profilePayload(form, canShare);
      if (profile) await api.put(`/profiles/${profile.id}`, payload);
      else await api.post("/profiles", payload);
      toast.success(t(profile ? "profiles.saved" : "profiles.created"));
      window.dispatchEvent(new Event(PROFILES_CHANGED_EVENT));
      onDone();
    } catch (error) {
      toast.error(apiErrorMessage(error, t("profiles.saveFailed")));
    } finally {
      setSaving(false);
    }
  };

  const text = (
    key: TextKey,
    label: string,
    options: { placeholder?: string; hint?: string; mono?: boolean } = {},
  ) => (
    <FormRow
      label={label}
      htmlFor={`${ids}-${key}`}
      hint={options.hint}
      error={
        touched && missing.includes(key) ? t("profiles.required") : undefined
      }
    >
      <Input
        id={`${ids}-${key}`}
        autoComplete="off"
        spellCheck={false}
        className={options.mono ? "font-mono" : undefined}
        placeholder={options.placeholder}
        value={form[key]}
        onChange={(event) => set(key, event.target.value)}
      />
    </FormRow>
  );

  const share = canShare && (
    <FormRow label={t("profiles.shareWithAll")}>
      <Switch
        aria-label={t("profiles.shareWithAll")}
        checked={form.shared}
        onCheckedChange={(value) => set("shared", value)}
      />
    </FormRow>
  );

  return (
    <FormPage
      title={
        profile
          ? t("profiles.editTitle", { name: profile.name })
          : t("profiles.new")
      }
      subPage
      onCancel={onDone}
      actions={
        <Button variant="primary" busy={saving} onClick={() => void save()}>
          {t("common.save")}
        </Button>
      }
      status={
        touched &&
        missing.length > 0 && (
          <ErrorLine>
            {t(
              stepCa
                ? "profiles.validationErrorStepCa"
                : "profiles.validationError",
            )}
          </ErrorLine>
        )
      }
      end={
        <Button variant="ghost" disabled={saving} onClick={onDone}>
          {t("common.cancel")}
        </Button>
      }
    >
      <SectionColumns
        side={
          !stepCa && (
            <SectionCard title={t("profiles.signing")}>
              {text("sshMount", t("profiles.sshMount"), {
                placeholder: "ssh-client-signer",
              })}
              {text("sshRole", t("profiles.sshRole"), {
                placeholder: "my-role",
              })}
              {text("validPrincipals", t("profiles.validPrincipals"), {
                placeholder: "root,deploy",
              })}
              <FormRow label={t("profiles.keyType")}>
                <Select
                  aria-label={t("profiles.keyType")}
                  value={form.keyType}
                  onValueChange={(value) => set("keyType", value)}
                  options={KEY_TYPES}
                />
              </FormRow>
            </SectionCard>
          )
        }
      >
        <SectionCard title={t("profiles.server")}>
          {text("name", t("profiles.name"), { placeholder: "Production" })}
          <FormRow label={t("profiles.provider")}>
            <Select
              aria-label={t("profiles.provider")}
              value={form.provider}
              onValueChange={(value) => set("provider", value as SignerKind)}
              options={SIGNER_KINDS.map((kind) => ({
                value: kind,
                label: t(`profiles.providers.${kind}`),
              }))}
            />
          </FormRow>
          {text(
            "vaultAddr",
            t(stepCa ? "profiles.caUrl" : "profiles.vaultAddr"),
            { placeholder: ADDRESS_PLACEHOLDER[form.provider] },
          )}
          {stepCa ? (
            <>
              {text("fingerprint", t("profiles.fingerprint"), {
                hint: t("profiles.fingerprintHint"),
                mono: true,
              })}
              {text("provisioner", t("profiles.provisioner"), {
                hint: t("profiles.provisionerHint"),
              })}
              <FormRow
                label={t("profiles.requireUsername")}
                hint={t("profiles.requireUsernameHint")}
              >
                <Switch
                  aria-label={t("profiles.requireUsername")}
                  checked={form.requireUsernamePrincipal}
                  onCheckedChange={(value) =>
                    set("requireUsernamePrincipal", value)
                  }
                />
              </FormRow>
            </>
          ) : (
            <>
              {text("vaultNamespace", t("profiles.namespace"), {
                placeholder: "admin",
              })}
              {text("oidcMount", t("profiles.oidcMount"), {
                placeholder: "oidc",
              })}
              {text("oidcRole", t("profiles.oidcRole"), {
                placeholder: "default",
              })}
            </>
          )}
          {share}
        </SectionCard>
      </SectionColumns>
    </FormPage>
  );
}
