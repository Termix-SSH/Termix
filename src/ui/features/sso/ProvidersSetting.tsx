import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useTranslation as useStrings } from "react-i18next";
import { toast } from "sonner";
import { usePluginApi, useTranslation } from "@/app-api";
import { AddButton, Button } from "@/components/button";
import { OutsideCard } from "@/components/card";
import { FormRow } from "@/components/form-row";
import { PencilIcon, TrashIcon } from "@/components/icons";
import { List, ListCard, ListRow, ListRowAction } from "@/components/list";
import { Select } from "@/components/select";
import { useConfirm } from "@/components/surface/surface-scope";
import { Switch } from "@/components/switch";
import { DirectoryForm } from "../ldap/DirectoryForm";
import {
  DIRECTORY_LABELS,
  directoryKind,
  directoryUrl,
  isDirectoryKind,
  ldapApi,
  testMessage,
  type Directory,
  type DirectoryKind,
} from "../ldap/ldap-api";
import { CopyLine } from "@/components/copy-line";
import { SsoProviderForm } from "./SsoProviderForm";
import {
  createSsoApi,
  type SsoProvider,
  type SsoProviderType,
} from "./sso-api";
import { anyErrorMessage } from "@/lib/error-message";

const TYPE_LABELS: Record<SsoProviderType | DirectoryKind, string> = {
  oidc: "OIDC",
  github: "GitHub",
  google: "Google",
  saml: "SAML",
  ...DIRECTORY_LABELS,
};

/** What the form edits: a saved one, or a new one with neither. */
interface Editing {
  provider?: SsoProvider;
  directory?: Directory;
}

/** One form for both kinds: the type says which fields are under it. */
function ProviderEditor({
  editing,
  newRedirectUri,
  envRoleMap,
  onClose,
  onSaved,
}: {
  editing: Editing;
  newRedirectUri: string;
  envRoleMap: string | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const { provider, directory } = editing;
  const saved = provider ?? directory;
  const [name, setName] = useState(saved?.name ?? "");
  const [type, setType] = useState<SsoProviderType | DirectoryKind>(
    directory ? directoryKind(directory.config) : (provider?.type ?? "oidc"),
  );
  const shared = {
    name,
    onNameChange: setName,
    title: saved ? t("providers.edit") : t("providers.add"),
    typeSelect: (
      <FormRow label={t("providers.type")}>
        <Select
          aria-label={t("providers.type")}
          value={type}
          disabled={!!saved}
          onValueChange={(value) => setType(value as typeof type)}
          options={Object.entries(TYPE_LABELS).map(([value, label]) => ({
            value,
            label,
          }))}
        />
      </FormRow>
    ),
    onClose,
    onSaved,
  };
  return (
    <OutsideCard>
      {isDirectoryKind(type) ? (
        <DirectoryForm {...shared} directory={directory ?? null} kind={type} />
      ) : (
        <SsoProviderForm
          {...shared}
          provider={provider ?? null}
          type={type}
          newRedirectUri={newRedirectUri}
          envRoleMap={envRoleMap}
        />
      )}
    </OutsideCard>
  );
}

function ProviderCard({
  name,
  type,
  enabled,
  onTest,
  onToggle,
  onEdit,
  onRemove,
  children,
}: {
  name: string;
  type: string;
  enabled: boolean;
  onTest: () => Promise<void>;
  onToggle: () => void;
  onEdit: () => void;
  onRemove: () => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const [testing, setTesting] = useState(false);
  return (
    <ListCard>
      <ListRow
        title={name}
        detail={type}
        actions={
          <>
            <Button
              variant="ghost"
              busy={testing}
              onClick={() => {
                setTesting(true);
                void onTest().finally(() => setTesting(false));
              }}
            >
              {t("providers.test")}
            </Button>
            <Switch
              aria-label={t("providers.enabled")}
              checked={enabled}
              onCheckedChange={onToggle}
            />
            <ListRowAction label={t("providers.edit")} onClick={onEdit}>
              <PencilIcon />
            </ListRowAction>
            <ListRowAction
              label={t("providers.delete")}
              tone="destructive"
              onClick={onRemove}
            >
              <TrashIcon />
            </ListRowAction>
          </>
        }
      />
      <div className="px-2 py-1">{children}</div>
    </ListCard>
  );
}

/**
 * Everything people can sign in with besides a password, in one list: SSO
 * providers, then LDAP directories. A schema field cannot express it.
 */
export function ProvidersSetting({
  values,
}: {
  values?: Record<string, unknown>;
}) {
  const { t } = useTranslation();
  const { t: ldapText } = useStrings("ldap");
  const confirm = useConfirm();
  const api = createSsoApi(usePluginApi());
  const [providers, setProviders] = useState<SsoProvider[] | null>(null);
  const [directories, setDirectories] = useState<Directory[]>([]);
  const [newRedirectUri, setNewRedirectUri] = useState("");
  const [envRoleMap, setEnvRoleMap] = useState<string | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);

  const load = useCallback(async () => {
    const failed = (error: unknown) =>
      toast.error(anyErrorMessage(error, t("providers.loadFailed")));
    // One of the two failing leaves the other usable.
    const found = ldapApi.list().catch((error) => {
      failed(error);
      return [];
    });
    try {
      const result = await api.list();
      setProviders(result.providers);
      setNewRedirectUri(result.newRedirectUri);
      setEnvRoleMap(result.envRoleMap ?? null);
    } catch (error) {
      setProviders([]);
      failed(error);
    }
    setDirectories(await found);
    // api is rebuilt each render from the same client.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function change(run: () => Promise<unknown>, failKey: string) {
    try {
      await run();
      await load();
    } catch (error) {
      toast.error(anyErrorMessage(error, t(failKey)));
    }
  }

  async function remove(run: () => Promise<void>) {
    const ok = await confirm({
      title: t("providers.deleteConfirm"),
      confirmLabel: t("common.delete"),
      destructive: true,
    });
    if (!ok) return;
    await change(async () => {
      await run();
      toast.success(t("providers.deleted"));
    }, "providers.deleteFailed");
  }

  async function testProvider(id: number) {
    try {
      await api.test(id);
      toast.success(t("providers.testPassed"));
    } catch {
      toast.error(t("providers.testFailed"));
    }
  }

  async function testDirectory(id: number) {
    try {
      const result = await ldapApi.test({ id });
      const message = testMessage(result, ldapText);
      if (result.ok) toast.success(message);
      else toast.error(message);
    } catch (error) {
      toast.error(anyErrorMessage(error, t("providers.testFailed")));
    }
  }

  if (providers === null) return null;

  return (
    <div className="flex flex-col gap-3">
      <List
        separated
        empty={
          <span className="text-small text-fg-dim">{t("providers.none")}</span>
        }
      >
        {[
          ...providers.map((provider) => (
            <ProviderCard
              key={`sso-${provider.id}`}
              name={provider.name}
              type={TYPE_LABELS[provider.type] ?? provider.type}
              enabled={provider.enabled}
              onTest={() => testProvider(provider.id)}
              onToggle={() =>
                void change(
                  () => api.update(provider.id, { enabled: !provider.enabled }),
                  "providers.saveFailed",
                )
              }
              onEdit={() => setEditing({ provider })}
              onRemove={() => void remove(() => api.remove(provider.id))}
            >
              <CopyLine value={provider.redirectUri} />
            </ProviderCard>
          )),
          ...directories.map((directory) => (
            <ProviderCard
              key={`ldap-${directory.id}`}
              name={directory.name}
              type={DIRECTORY_LABELS[directoryKind(directory.config)]}
              enabled={directory.enabled}
              onTest={() => testDirectory(directory.id)}
              onToggle={() =>
                void change(
                  () =>
                    ldapApi.update(directory.id, {
                      enabled: !directory.enabled,
                    }),
                  "providers.saveFailed",
                )
              }
              onEdit={() => setEditing({ directory })}
              onRemove={() => void remove(() => ldapApi.remove(directory.id))}
            >
              <span className="block truncate font-mono text-small text-fg-dim">
                {directoryUrl(directory.config)}
              </span>
            </ProviderCard>
          )),
        ]}
      </List>
      {values?.enabled === false && directories.length > 0 && (
        <p className="text-small text-fg-dim">{ldapText("providers.ssoOff")}</p>
      )}
      <AddButton
        className="self-start"
        onClick={() => setEditing({})}
        label={t("providers.add")}
      />
      {editing && (
        <ProviderEditor
          editing={editing}
          newRedirectUri={newRedirectUri}
          envRoleMap={envRoleMap}
          onClose={() => setEditing(null)}
          onSaved={() => void load()}
        />
      )}
    </div>
  );
}
