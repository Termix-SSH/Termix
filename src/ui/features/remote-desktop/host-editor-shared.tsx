import type { ReactNode } from "react";
import { HOST_PROTOCOL_SECRET_KEPT, useTranslation } from "@/app-api";
import { Button, ButtonGroup } from "@/components/button";
import { DocsLink } from "@/components/docs-link";
import { FormRow } from "@/components/form-row";
import { PasswordInput } from "@/components/password-input";
import { SectionCard } from "@/components/section-card";
import { Select } from "@/components/select";
import { docsUrl } from "@/lib/docs";
import type { RemoteDesktopForm, RemoteFormSetField } from "./remote-form";

export type HostEditorForm = RemoteDesktopForm;
export type HostEditorSetField = RemoteFormSetField;

export type GuacFieldSetter = (key: string, value: unknown) => void;

/** What every protocol tab of the host editor gets. */
export interface HostEditorTabProps {
  /** False in the simple host editor: connection and login only. */
  advanced?: boolean;
  /** False to leave out the connection and login cards shown elsewhere. */
  basic?: boolean;
  form: HostEditorForm;
  setField: HostEditorSetField;
  setGuacField: GuacFieldSetter;
  credentials?: { id: string; name: string; username: string }[];
}

/** The docs link at the right of a card heading. */
export function DocsAction({ page }: { page: Parameters<typeof docsUrl>[0] }) {
  const { t } = useTranslation();
  return <DocsLink href={docsUrl(page)} label={t("hosts.docsLink")} />;
}

export function ConnectionCard({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <SectionCard
      title={t("hosts.guac.connection")}
      icon={null}
      action={<DocsAction page="remoteDesktop" />}
    >
      {children}
    </SectionCard>
  );
}

type LoginProtocol = "rdp" | "vnc" | "ard" | "telnet" | "rustdesk";

/** A password that shows it is saved without ever showing it. */
export function RemotePasswordField({
  protocol,
  label,
  hint,
  form,
  setField,
}: {
  protocol: LoginProtocol;
  label: string;
  hint?: string;
  form: HostEditorForm;
  setField: HostEditorSetField;
}) {
  const { t } = useTranslation();
  const name = `${protocol}Password` as const;
  const saved = form[name] === HOST_PROTOCOL_SECRET_KEPT;
  return (
    <FormRow label={label} hint={hint}>
      <PasswordInput
        placeholder={saved ? t("hosts.guac.passwordSaved") : "••••••••"}
        value={saved ? "" : form[name]}
        onFocus={() => {
          if (saved) setField(name, "");
        }}
        onChange={(e) => setField(name, e.target.value)}
        onGenerate={(value) => setField(name, value)}
      />
    </FormRow>
  );
}

/** The login of a protocol: typed in (`children`), a saved credential or none. */
export function RemoteLoginCard({
  protocol,
  allowNone = false,
  form,
  setField,
  credentials = [],
  children,
  after,
}: Pick<HostEditorTabProps, "form" | "setField" | "credentials"> & {
  protocol: LoginProtocol;
  allowNone?: boolean;
  children: ReactNode;
  /** Fields a typed login and a saved one both have. */
  after?: ReactNode;
}) {
  const { t } = useTranslation();
  const authType = `${protocol}AuthType` as const;
  const credentialId = `${protocol}CredentialId` as const;
  const canPick = credentials.length > 0;
  const none = allowNone && form[authType] === "none";
  const choices = [
    ["direct", "authTypeDirect"],
    ...(canPick ? [["credential", "authTypeCredential"] as const] : []),
    ...(allowNone ? [["none", "authTypeNone"] as const] : []),
  ] as const;

  return (
    <SectionCard title={t("hosts.guac.authentication")} icon={null}>
      {choices.length > 1 && (
        <FormRow label={t("hosts.guac.authMethod")}>
          <ButtonGroup label={t("hosts.guac.authMethod")}>
            {choices.map(([value, label]) => (
              <Button
                key={value}
                type="button"
                aria-pressed={form[authType] === value}
                onClick={() => setField(authType, value as "direct")}
              >
                {t(`hosts.guac.${label}`)}
              </Button>
            ))}
          </ButtonGroup>
        </FormRow>
      )}
      {none ? (
        <p className="text-small text-fg-dim">
          {t("hosts.guac.authTypeNoneDesc")}
        </p>
      ) : canPick && form[authType] === "credential" ? (
        <FormRow label={t("hosts.guac.storedCredential")}>
          <Select
            value={form[credentialId]}
            onChange={(e) => setField(credentialId, e.target.value)}
          >
            <option value="">{t("hosts.guac.selectCredential")}</option>
            {credentials.map((c) => (
              <option key={c.id} value={c.id}>
                {c.username ? `${c.name} (${c.username})` : c.name}
              </option>
            ))}
          </Select>
        </FormRow>
      ) : (
        children
      )}
      {!none && after}
    </SectionCard>
  );
}
