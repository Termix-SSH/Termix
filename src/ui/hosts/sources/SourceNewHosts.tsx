import { useTranslation } from "react-i18next";
import { Field, SelectField, TextField } from "@/components/form-fields";
import { FileDirectoryIcon } from "@/components/icons";
import { SectionCard } from "@/components/section-card";
import { useSshAuthProviders } from "@/hooks/useSshAuthProviders";
import { useFolderOptions } from "@/hosts/editor/use-folder-options";
import { FolderPathPicker } from "@/hosts/FolderPathPicker";
import { useShellController } from "@/shell/controller/shell-context";
import type { SourcePlacement, SourceTypeInfo } from "@/types/host-sources";
import type { ChangeSourceSettings, SourceSettings } from "./source-settings";

// Whoever wants one of these on every new host saves it as a credential.
const NEEDS_SECRET = ["password", "key"];

interface Credential {
  id: string;
  name: string;
  username: string;
}

function LoginRows({
  settings,
  change,
  credentials,
  asksUsername,
  defaultUsername,
}: {
  settings: SourceSettings;
  change: ChangeSourceSettings;
  credentials: Credential[];
  asksUsername: boolean;
  defaultUsername: string;
}) {
  const { t } = useTranslation();
  const providers = useSshAuthProviders();
  const { authType, credentialId } = settings;
  const picked = credentials.find(({ id }) => id === credentialId);
  const logins = providers.providers
    .filter(
      (option) =>
        (option.available && !NEEDS_SECRET.includes(option.type)) ||
        option.type === authType,
    )
    .map((option) => ({
      value: option.type,
      label: t(option.editorTitleKey ?? option.labelKey, {
        defaultValue: option.type,
      }),
    }));

  return (
    <>
      <SelectField
        label={t("hostSources.login")}
        hint={authType === "none" ? t("hostSources.loginNoneHint") : undefined}
        value={authType}
        onChange={(value) => change({ authType: value })}
        options={logins}
      />
      {authType === "credential" && (
        <SelectField
          label={t("hosts.credential")}
          value={credentialId}
          placeholder={t("hostSources.pickCredential")}
          hint={
            credentials.length === 0
              ? t("hostSources.noCredentials")
              : undefined
          }
          onChange={(value) => change({ credentialId: value })}
          options={credentials.map((credential) => ({
            value: credential.id,
            label: credential.username
              ? `${credential.name} | ${credential.username}`
              : credential.name,
          }))}
        />
      )}
      {asksUsername && (
        <TextField
          label={t("hosts.username")}
          value={settings.username}
          placeholder={
            (authType === "credential" && picked?.username) || defaultUsername
          }
          onChange={(value) => change({ username: value })}
        />
      )}
    </>
  );
}

/** What a host the source adds gets: sign in, user, folder and place. */
export function SourceNewHosts({
  type,
  listedFolder,
  settings,
  change,
  credentials,
  asksUsername,
}: {
  type: SourceTypeInfo;
  /** The folder the source suggests, once it has been read. */
  listedFolder: string | undefined;
  settings: SourceSettings;
  change: ChangeSourceSettings;
  credentials: Credential[];
  asksUsername: boolean;
}) {
  const { t } = useTranslation();
  const { hosts } = useShellController();
  const { folderPaths, folderMeta } = useFolderOptions(hosts.list);
  const { folder } = settings;
  const parent = type.parentLabelKey ? t(type.parentLabelKey) : "";
  const folderHint = listedFolder
    ? t("hostSources.folderHint", { folder: listedFolder })
    : t("hostSources.folderHintUnread");

  return (
    <SectionCard title={t("hostSources.newHosts")} icon={<FileDirectoryIcon />}>
      <LoginRows
        settings={settings}
        change={change}
        credentials={credentials}
        asksUsername={asksUsername}
        defaultUsername={type.defaultUsername ?? ""}
      />
      <Field label={t("hosts.folder")} hint={folder ? undefined : folderHint}>
        <FolderPathPicker
          value={folder}
          onChange={(value) => change({ folder: value })}
          folderPaths={folderPaths}
          folderMeta={folderMeta}
        />
      </Field>
      {parent && (
        <SelectField
          label={t("hostSources.placement.label", { parent })}
          value={settings.placement}
          onChange={(value) => change({ placement: value as SourcePlacement })}
          options={(["folder", "group", "parent"] as const).map((value) => ({
            value,
            label: t(`hostSources.placement.${value}`, { parent }),
          }))}
        />
      )}
    </SectionCard>
  );
}
