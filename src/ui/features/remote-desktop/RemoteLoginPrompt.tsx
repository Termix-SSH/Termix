import { useId, useState } from "react";
import { PanePrompt } from "@/components/surface/surface-scope";
import { Button } from "@/components/button";
import { Input } from "@/components/input";
import { PasswordInput } from "@/components/password-input";
import { FormRow } from "@/components/form-row";
import { useTranslation } from "@/app-api";

export interface PromptedLogin {
  username: string;
  password: string;
  domain: string;
}

/** The login a host asks for on each connect, inside the session pane. */
export function RemoteLoginPrompt({
  host,
  username: savedUsername,
  domain,
  withDomain,
  onSubmit,
  onCancel,
}: {
  host: string;
  username?: string;
  domain?: string;
  /** Only RDP logins have a domain. */
  withDomain?: boolean;
  onSubmit: (login: PromptedLogin) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [username, setUsername] = useState(savedUsername ?? "");
  const [password, setPassword] = useState("");
  const [domainDraft, setDomainDraft] = useState(domain ?? "");
  const formId = `${id}-form`;
  return (
    <PanePrompt
      open
      layer="connection"
      title={t("remoteDesktop.credentialPromptTitle", { host })}
      description={t("remoteDesktop.credentialPromptDescription")}
      onCancel={onCancel}
      actions={
        <>
          <Button variant="ghost" onClick={onCancel}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form={formId} variant="primary">
            {t("remoteDesktop.connect")}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit({ username, password, domain: domainDraft });
        }}
      >
        <FormRow label={t("hosts.guac.username")} htmlFor={`${id}-user`}>
          <Input
            id={`${id}-user`}
            autoFocus={!savedUsername}
            autoComplete="username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />
        </FormRow>
        {withDomain && (
          <FormRow label={t("hosts.guac.domain")} htmlFor={`${id}-domain`}>
            <Input
              id={`${id}-domain`}
              value={domainDraft}
              onChange={(e) => setDomainDraft(e.target.value)}
            />
          </FormRow>
        )}
        <FormRow label={t("hosts.guac.password")} htmlFor={`${id}-password`}>
          <PasswordInput
            id={`${id}-password`}
            autoFocus={!!savedUsername}
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </FormRow>
      </form>
    </PanePrompt>
  );
}
