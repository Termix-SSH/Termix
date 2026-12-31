import { useEffect, useState, type KeyboardEvent } from "react";
import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import { getCredentials } from "@/api/credentials-api";
import { FormRow } from "@/components/form-row";
import { Input } from "@/components/input";
import { PasswordInput } from "@/components/password-input";
import { SectionCard } from "@/components/section-card";
import { Select } from "@/components/select";
import { Textarea } from "@/components/textarea";
import { mapCredentials } from "@/sidebar/HostManagerData";
import type { QuickConnectState } from "./use-quick-connect-form";

function CredentialRow({ form }: { form: QuickConnectState }) {
  const { t } = useTranslation();
  const [credentials, setCredentials] = useState<
    { id: string; name: string; username: string }[]
  >([]);
  useEffect(() => {
    getCredentials()
      .then((res) => setCredentials(mapCredentials(res)))
      .catch(() => toast.error(t("newUi.sidebar.quickConnect.loadFailed")));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loaded once
  }, []);
  const { login } = form;

  return (
    <FormRow label={t("newUi.sidebar.quickConnect.credentialLabel")}>
      <Select
        value={login.credentialId}
        onChange={(e) => {
          const id = e.target.value;
          login.setCredentialId(id);
          const picked = credentials.find((c) => c.id === id);
          if (picked?.username) login.setUsername(picked.username);
        }}
      >
        <option value="">
          {t("newUi.sidebar.quickConnect.credentialPlaceholder")}
        </option>
        {credentials.map((c) => (
          <option key={c.id} value={c.id}>
            {c.username ? `${c.name} (${c.username})` : c.name}
          </option>
        ))}
      </Select>
    </FormRow>
  );
}

function UsernameRow({
  form,
  onEnter,
}: {
  form: QuickConnectState;
  onEnter: (event: KeyboardEvent) => void;
}) {
  const { t } = useTranslation();
  const { username, setUsername } = form.login;
  return (
    <FormRow label={t("newUi.sidebar.quickConnect.usernameLabel")}>
      <Input
        placeholder={t("newUi.sidebar.quickConnect.usernamePlaceholder")}
        value={username}
        onFocus={() => {
          if (username === "root") setUsername("");
        }}
        onBlur={() => {
          if (username === "") setUsername("root");
        }}
        onChange={(e) => setUsername(e.target.value)}
        onKeyDown={onEnter}
      />
    </FormRow>
  );
}

/** The fields of the picked sign in method, for SSH. */
function MethodRows({ form }: { form: QuickConnectState }) {
  const { t } = useTranslation();
  const { login, protocol } = form;
  const { Editor } = login;
  if (login.authType === "credential") return <CredentialRow form={form} />;
  if (login.authType === "key")
    return (
      <FormRow label={t("newUi.sidebar.quickConnect.privateKeyLabel")}>
        <Textarea
          placeholder={t("newUi.sidebar.quickConnect.privateKeyPlaceholder")}
          value={login.privateKey}
          onChange={(e) => login.setPrivateKey(e.target.value)}
          className="h-compact-list resize-none font-mono"
        />
      </FormRow>
    );
  if (!Editor) return null;
  return (
    <Editor
      form={{
        ...login.authFields,
        ip: form.host,
        port: protocol.port,
        username: login.username,
      }}
      setField={(key, value) => {
        if (key === "ip") form.setHost(String(value ?? ""));
        else if (key === "port") protocol.setPort(String(value ?? ""));
        else if (key === "username") login.setUsername(String(value ?? ""));
        else login.setAuthField(key, value);
      }}
    />
  );
}

/** Who to sign in as, and how. */
export function QuickConnectLogin({
  form,
  focusPassword,
  onEnter,
}: {
  form: QuickConnectState;
  focusPassword: boolean;
  onEnter: (event: KeyboardEvent) => void;
}) {
  const { t } = useTranslation();
  const { login, protocol, isOther } = form;
  const { options } = protocol;

  return (
    <SectionCard title={t("hosts.authentication")} icon={null}>
      {!options?.noUsername && <UsernameRow form={form} onEnter={onEnter} />}
      {!isOther && login.options.length > 0 && (
        <FormRow label={t("hostEditor.signInWith")}>
          <Select
            value={login.authType}
            onChange={(e) => login.setAuthType(e.target.value)}
          >
            {login.options.map((option) => (
              <option key={option.type} value={option.type}>
                {t(option.editorTitleKey ?? option.labelKey)}
              </option>
            ))}
          </Select>
        </FormRow>
      )}
      {(isOther || login.authType === "password") && (
        <FormRow label={t("newUi.sidebar.quickConnect.passwordLabel")}>
          <PasswordInput
            placeholder={t("newUi.sidebar.quickConnect.passwordPlaceholder")}
            value={login.password}
            autoFocus={focusPassword}
            onChange={(e) => login.setPassword(e.target.value)}
            onKeyDown={onEnter}
          />
        </FormRow>
      )}
      {options?.showDomain && (
        <FormRow label={t("newUi.sidebar.quickConnect.domainLabel")}>
          <Input
            placeholder={t("newUi.sidebar.quickConnect.domainPlaceholder")}
            value={form.domain}
            onChange={(e) => form.setDomain(e.target.value)}
            onKeyDown={onEnter}
          />
        </FormRow>
      )}
      {!isOther && <MethodRows form={form} />}
    </SectionCard>
  );
}
