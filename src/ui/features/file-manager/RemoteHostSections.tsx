import { useId } from "react";
import { RowLabelContext } from "@/components/row-label";
import { featureSettings, patchFeatureSettings } from "@/lib/feature-settings";
import { Button, ButtonGroup } from "@/components/button";
import type { ReactNode } from "react";
import {
  HOST_PROTOCOL_SECRET_KEPT,
  useTranslation,
  type HostEditorSectionProps,
  type HostProtocolAuthForm,
} from "@/app-api";
import { FakeSwitch, SectionCard, SettingRow } from "@/components/section-card";
import { Input } from "@/components/input";
import { PasswordInput } from "@/components/password-input";
import { Select } from "@/components/select";
import { GlobeIcon, ShieldIcon } from "@/components/icons";

const PLUGIN_ID = "file-manager";

type Logins = Record<string, HostProtocolAuthForm>;

const EMPTY: HostProtocolAuthForm = {
  authType: "direct",
  credentialId: "",
  username: "",
  password: "",
  fields: {},
};

const LABEL = "text-small font-strong text-fg-dim";
/** This plugin's settings on the host form, and a setter for one key. */
function useHostSettings(props: HostEditorSectionProps) {
  const mine = featureSettings(props.form, PLUGIN_ID);
  const setSetting = (key: string, value: unknown) =>
    props.updateForm(patchFeatureSettings(PLUGIN_ID, { [key]: value }));
  return { mine, setSetting };
}

/** The login a protocol uses: typed in, a saved credential, or anonymous. */
function ProtocolLogin({
  protocol,
  props,
  anonymousNoteKey,
  usernamePlaceholder,
}: {
  protocol: string;
  props: HostEditorSectionProps;
  anonymousNoteKey: string;
  usernamePlaceholder?: string;
}) {
  const { t } = useTranslation();
  const login: HostProtocolAuthForm = {
    ...EMPTY,
    ...((props.form?.protocolAuth as Logins | undefined)?.[protocol] ?? {}),
  };
  const credentials = (props.credentials ?? []) as Array<{
    id: string;
    name: string;
    username: string;
  }>;
  const setLogin = (patch: Partial<HostProtocolAuthForm>) =>
    props.updateForm((current) => {
      const bag = (current.protocolAuth as Logins | undefined) ?? {};
      return {
        protocolAuth: {
          ...bag,
          [protocol]: { ...EMPTY, ...bag[protocol], ...patch },
        },
      };
    });

  return (
    <SectionCard
      title={t("ftp.login")}
      icon={<ShieldIcon className="size-icon" />}
    >
      <div className="flex flex-col gap-4 py-3">
        <ButtonGroup label={t("ftp.login")}>
          {(["direct", "credential", "none"] as const).map((m) => (
            <Button
              key={m}
              aria-pressed={login.authType === m}
              onClick={() => setLogin({ authType: m })}
            >
              {t(`ftp.auth.${m}`)}
            </Button>
          ))}
        </ButtonGroup>
        {login.authType === "credential" ? (
          <Select
            aria-label={t("ftp.selectCredential")}
            value={login.credentialId}
            onChange={(e) => setLogin({ credentialId: e.target.value })}
          >
            <option value="">{t("ftp.selectCredential")}</option>
            {credentials.map((c) => (
              <option key={c.id} value={c.id}>
                {c.username ? `${c.name} (${c.username})` : c.name}
              </option>
            ))}
          </Select>
        ) : login.authType === "none" ? (
          <p className="text-small text-fg-dim">{t(anonymousNoteKey)}</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="flex flex-col gap-1">
              <label className={LABEL}>{t("ftp.username")}</label>
              <Input
                aria-label={t("ftp.username")}
                placeholder={usernamePlaceholder}
                value={login.username}
                onChange={(e) => setLogin({ username: e.target.value })}
              />
            </div>
            <div className="flex flex-col gap-1">
              <label className={LABEL}>{t("ftp.password")}</label>
              <PasswordInput
                aria-label={t("ftp.password")}
                className="h-control text-small pe-6"
                placeholder={
                  login.password === HOST_PROTOCOL_SECRET_KEPT
                    ? t("ftp.passwordSaved")
                    : "••••••••"
                }
                value={
                  login.password === HOST_PROTOCOL_SECRET_KEPT
                    ? ""
                    : login.password
                }
                onChange={(e) => setLogin({ password: e.target.value })}
              />
            </div>
          </div>
        )}
      </div>
    </SectionCard>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <label id={id} className={LABEL}>
        {label}
      </label>
      <RowLabelContext.Provider value={id}>{children}</RowLabelContext.Provider>
    </div>
  );
}

export function FtpHostSection(props: HostEditorSectionProps) {
  const { t } = useTranslation();
  const { mine, setSetting } = useHostSettings(props);
  const secure = String(mine.ftpSecure ?? "none");
  return (
    <>
      <SectionCard
        title={t("ftp.connection")}
        icon={<GlobeIcon className="size-icon" />}
      >
        <div className="flex flex-col gap-4 py-3">
          <div className="flex flex-col gap-1">
            <label className={LABEL}>{t("ftp.port")}</label>
            <Input
              aria-label={t("ftp.port")}
              type="number"
              placeholder="21"
              value={Number(mine.ftpPort ?? 21)}
              onChange={(e) => setSetting("ftpPort", Number(e.target.value))}
            />
          </div>
          <div className="flex flex-col gap-1">
            <label className={LABEL}>{t("ftp.security")}</label>
            <Select
              aria-label={t("ftp.security")}
              value={secure}
              onChange={(e) => setSetting("ftpSecure", e.target.value)}
            >
              <option value="none">{t("ftp.securityNone")}</option>
              <option value="explicit">{t("ftp.securityExplicit")}</option>
              <option value="implicit">{t("ftp.securityImplicit")}</option>
            </Select>
          </div>
          {secure !== "none" && (
            <SettingRow
              label={t("ftp.allowSelfSigned")}
              description={t("ftp.allowSelfSignedDesc")}
            >
              <FakeSwitch
                checked={mine.ftpAllowSelfSigned === true}
                onChange={(v) => setSetting("ftpAllowSelfSigned", v)}
              />
            </SettingRow>
          )}
        </div>
      </SectionCard>
      <ProtocolLogin
        protocol="ftp"
        props={props}
        anonymousNoteKey="ftp.anonymousNote"
        usernamePlaceholder="anonymous"
      />
    </>
  );
}

export function WebdavHostSection(props: HostEditorSectionProps) {
  const { t } = useTranslation();
  const { mine, setSetting } = useHostSettings(props);
  const secure = mine.webdavHttps !== false;
  return (
    <>
      <SectionCard
        title={t("ftp.connection")}
        icon={<GlobeIcon className="size-icon" />}
      >
        <div className="flex flex-col gap-4 py-3">
          <SettingRow
            label={t("webdav.https")}
            description={t("webdav.httpsDesc")}
          >
            <FakeSwitch
              checked={secure}
              onChange={(v) => setSetting("webdavHttps", v)}
            />
          </SettingRow>
          <Field label={t("ftp.port")}>
            <Input
              type="number"
              placeholder={secure ? "443" : "80"}
              value={mine.webdavPort ? Number(mine.webdavPort) : ""}
              onChange={(e) =>
                setSetting("webdavPort", Number(e.target.value) || 0)
              }
            />
          </Field>
          <Field label={t("webdav.path")}>
            <Input
              placeholder="/remote.php/dav/files/me"
              value={String(mine.webdavPath ?? "")}
              onChange={(e) => setSetting("webdavPath", e.target.value)}
            />
          </Field>
          <p className="text-small text-fg-dim">{t("webdav.pathHint")}</p>
          {secure && (
            <SettingRow
              label={t("ftp.allowSelfSigned")}
              description={t("ftp.allowSelfSignedDesc")}
            >
              <FakeSwitch
                checked={mine.webdavAllowSelfSigned === true}
                onChange={(v) => setSetting("webdavAllowSelfSigned", v)}
              />
            </SettingRow>
          )}
        </div>
      </SectionCard>
      <ProtocolLogin
        protocol="webdav"
        props={props}
        anonymousNoteKey="webdav.anonymousNote"
      />
    </>
  );
}

export function SmbHostSection(props: HostEditorSectionProps) {
  const { t } = useTranslation();
  const { mine, setSetting } = useHostSettings(props);
  return (
    <>
      <SectionCard
        title={t("ftp.connection")}
        icon={<GlobeIcon className="size-icon" />}
      >
        <div className="flex flex-col gap-4 py-3">
          <Field label={t("smb.share")}>
            <Input
              placeholder="media"
              value={String(mine.smbShare ?? "")}
              onChange={(e) => setSetting("smbShare", e.target.value)}
            />
            <p className="text-small text-fg-dim">{t("smb.shareHint")}</p>
          </Field>
          <Field label={t("smb.domain")}>
            <Input
              placeholder="WORKGROUP"
              value={String(mine.smbDomain ?? "")}
              onChange={(e) => setSetting("smbDomain", e.target.value)}
            />
          </Field>
          <Field label={t("ftp.port")}>
            <Input
              type="number"
              placeholder="445"
              value={mine.smbPort ? Number(mine.smbPort) : ""}
              onChange={(e) =>
                setSetting("smbPort", Number(e.target.value) || 0)
              }
            />
          </Field>
          <p className="text-small text-fg-dim">{t("smb.limits")}</p>
        </div>
      </SectionCard>
      <ProtocolLogin
        protocol="smb"
        props={props}
        anonymousNoteKey="smb.guestNote"
      />
    </>
  );
}
