import { formatDate } from "@/lib/format";
import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { refusedPasswordText, usePasswordRules } from "@/auth/password-rules";
import { Button, AddButton } from "@/components/button";
import { Input } from "@/components/input";
import { PasswordInput } from "@/components/password-input";
import { Switch } from "@/components/switch";
import { UserAvatar } from "@/components/user-avatar";
import { setUserPictureShown } from "@/api/user-pictures-api";
import { refreshUserPictures, useUserPictures } from "@/lib/user-pictures";
import { Badge } from "@/components/badge";
import { ListRow } from "@/components/list";
import { FormActions, FormRow } from "@/components/form-row";
import { KeyIcon, TrashIcon } from "@/components/icons";
import { useConfirm } from "@/components/surface/surface-hooks";
import { changePassword, getUserInfo, logoutUser } from "@/api/auth-api";
import { getUserRoles } from "@/api/rbac-api";
import type { LinkedAccountInfo, UserInfo } from "@/api/types";
import {
  apiKeyAddresses,
  deleteMyApiKey,
  getMyApiKeys,
  type ApiKey,
  deleteAccount,
} from "@/api/user-management-api";
import { isElectron } from "@/lib/electron";
import { roleLabel } from "@/lib/role-label";
import { useLoginMethods, useSecondFactors } from "@/registry/auth-registry";
import { updateMyProfile } from "@/api/user-lifecycle-api";
import { NewApiKeyForm } from "./NewApiKeyForm";
import { CopiedPasswords } from "./CopiedPasswords";
import { YourData } from "./YourData";
import { LoginHistory } from "../server/LoginHistory";
import { Sessions } from "../server/Sessions";
import {
  Advanced,
  Block,
  Muted,
  PlaceBody,
  ServerSwitch,
  SettingRow,
} from "../parts";
import {
  getPluginUserSettings,
  updatePluginUserSettings,
} from "@/api/plugins-api";
import { getLoginRules } from "@/api/login-security-api";
import { PlaceFields } from "../PlaceFields";
import { useSettings } from "../context";
import { apiErrorMessage } from "@/lib/error-message";

/** Which setting a sign in method's own screen is, by feature and method. */
const ENROLLMENT_SETTING: Record<string, string> = {
  "totp:totp": "account.twoStep",
  "webauthn:passkey": "account.passkeys",
  "sso:oidc": "account.linkedLogins",
};

/** The badge before the roles says these already. */
const ACCOUNT_KINDS = ["rbac.roles.admin", "rbac.roles.user"];

/** Only for someone whose sign in gave a profile picture. */
function Picture() {
  const { t } = useTranslation();
  const { shown } = useUserPictures();
  if (shown === null) return null;
  const save = async (next: boolean) => {
    try {
      await setUserPictureShown(next);
      await refreshUserPictures();
    } catch (error) {
      toast.error(
        apiErrorMessage(error, t("settings.account.pictureSaveFailed")),
      );
    }
  };
  return (
    <FormRow
      label={t("settings.account.picture")}
      hint={t("settings.account.pictureHint")}
    >
      <div className="flex min-h-control items-center gap-2">
        <Switch
          aria-label={t("settings.account.picture")}
          checked={shown}
          onCheckedChange={(next) => void save(next)}
        />
        <UserAvatar />
      </div>
    </FormRow>
  );
}

function Profile({ info }: { info: UserInfo }) {
  const { t } = useTranslation();
  const editable = !isElectron();
  const [displayName, setDisplayName] = React.useState(info.display_name ?? "");
  const [email, setEmail] = React.useState(info.email ?? "");
  const [savedEmail, setSavedEmail] = React.useState(
    (info.email ?? "").toLowerCase(),
  );
  const [password, setPassword] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const [roles, setRoles] = React.useState<string[]>([]);
  const linked = info.linked ?? null;
  const isAdmin = linked ? linked.isAdmin : info.is_admin;

  React.useEffect(() => {
    if (linked) {
      setRoles(linked.roles);
      return;
    }
    getUserRoles(info.userId)
      .then(({ roles: list }) =>
        setRoles((list ?? []).map((role) => role.roleDisplayName)),
      )
      .catch(() => {});
  }, [info.userId, linked]);

  // Reset codes go to the email, so moving it takes the password.
  const needsPassword =
    (!info.is_external || !!info.is_dual_auth) &&
    email.trim().toLowerCase() !== savedEmail;

  const save = async () => {
    setSaving(true);
    try {
      await updateMyProfile({
        displayName: displayName.trim() || null,
        email: email.trim() || null,
        ...(needsPassword ? { currentPassword: password } : {}),
      });
      setSavedEmail(email.trim().toLowerCase());
      setPassword("");
      toast.success(t("settings.account.profileSaved"));
    } catch (error) {
      toast.error(
        apiErrorMessage(error, t("settings.account.profileSaveFailed")),
      );
    } finally {
      setSaving(false);
    }
  };

  const method = info.is_dual_auth
    ? t("settings.account.methodDual")
    : info.is_external
      ? t("settings.account.methodExternal")
      : t("settings.account.methodLocal");

  return (
    <Block title={t("settings.account.profile")}>
      <SettingRow
        id="account.profile"
        label={t("settings.account.username")}
        hint={
          linked &&
          t("settings.account.linkedTo", {
            server: linked.serverName || linked.serverUrl,
          })
        }
      >
        <div className="flex min-h-control flex-wrap items-center gap-2 text-normal text-fg">
          <span>{linked?.username || info.username}</span>
          <Badge variant={isAdmin ? "accent" : "neutral"}>
            {isAdmin
              ? t("settings.account.roleAdmin")
              : t("settings.account.roleUser")}
          </Badge>
          {roles
            .filter((role) => !ACCOUNT_KINDS.includes(role))
            .map((role) => (
              <Badge key={role}>{roleLabel(t, role)}</Badge>
            ))}
          <span className="text-fg-dim">{method}</span>
        </div>
      </SettingRow>
      <Picture />
      {editable && (
        <>
          <FormRow label={t("settings.account.displayName")}>
            <Input
              value={displayName}
              maxLength={80}
              onChange={(event) => setDisplayName(event.target.value)}
            />
          </FormRow>
          <FormRow
            label={t("settings.account.email")}
            hint={t("settings.account.emailHint")}
          >
            <Input
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </FormRow>
          {needsPassword && (
            <FormRow label={t("settings.account.emailPassword")}>
              <PasswordInput
                value={password}
                autoComplete="current-password"
                onChange={(event) => setPassword(event.target.value)}
              />
            </FormRow>
          )}
          <FormActions>
            <Button
              disabled={saving || (needsPassword && !password)}
              onClick={() => void save()}
            >
              {t("common.save")}
            </Button>
          </FormActions>
        </>
      )}
    </Block>
  );
}

function Password() {
  const { t } = useTranslation();
  const { onLogout } = useSettings();
  const { minLength } = usePasswordRules();
  const [current, setCurrent] = React.useState("");
  const [next, setNext] = React.useState("");
  const [again, setAgain] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);

  const save = async () => {
    if (!current || !next)
      return setError(t("settings.account.passwordFields"));
    if (next !== again) return setError(t("settings.account.passwordMismatch"));
    if (next.length < minLength)
      return setError(t("settings.account.passwordShort", { min: minLength }));
    setError(null);
    setSaving(true);
    try {
      await changePassword(current, next);
      toast.success(t("settings.account.passwordChanged"));
      setCurrent("");
      setNext("");
      setAgain("");
      onLogout?.();
    } catch (failure) {
      setError(
        refusedPasswordText(failure, t) ??
          apiErrorMessage(failure, t("settings.account.passwordFailed")),
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <Block title={t("settings.account.password")}>
      <SettingRow
        id="account.password"
        label={t("settings.account.currentPassword")}
      >
        <PasswordInput
          value={current}
          autoComplete="current-password"
          onChange={(event) => setCurrent(event.target.value)}
        />
      </SettingRow>
      <FormRow
        label={t("settings.account.newPassword")}
        hint={t("auth.minChars", { min: minLength })}
      >
        <PasswordInput
          value={next}
          autoComplete="new-password"
          onChange={(event) => setNext(event.target.value)}
        />
      </FormRow>
      <FormRow label={t("settings.account.confirmPassword")} error={error}>
        <PasswordInput
          value={again}
          autoComplete="new-password"
          onChange={(event) => setAgain(event.target.value)}
          onKeyDown={(event) => event.key === "Enter" && void save()}
        />
      </FormRow>
      <FormActions>
        <Button disabled={saving} onClick={() => void save()}>
          <KeyIcon />
          {t("settings.account.changePassword")}
        </Button>
      </FormActions>
    </Block>
  );
}

/**
 * A linked desktop signs in as an account on the server, so its second factor,
 * passkeys, API keys and sessions are there. A passkey also only works on the
 * server's address.
 */
function SignInOnServer({ linked }: { linked: LinkedAccountInfo }) {
  const { t } = useTranslation();
  return (
    <SettingRow
      id="account.passkeys"
      label={t("settings.account.signInOnServer")}
      hint={t("settings.account.signInOnServerHint", {
        server: linked.serverName || linked.serverUrl,
      })}
    >
      <Button
        onClick={() =>
          window.open(
            `${linked.serverUrl.replace(/\/+$/, "")}/?open=account`,
            "_blank",
            "noopener,noreferrer",
          )
        }
      >
        {t("settings.account.openInBrowser")}
      </Button>
    </SettingRow>
  );
}

/** Second factors, passkeys and linked logins, each from its own feature. */
function SignInMethods() {
  const { t } = useTranslation();
  const methods = useLoginMethods();
  const factors = useSecondFactors();
  const entries = [...factors, ...methods].filter((entry) => entry.enrollment);
  return (
    <>
      {entries
        .sort(
          (a, b) =>
            t(a.titleKey).localeCompare(t(b.titleKey)) ||
            a.id.localeCompare(b.id),
        )
        .map((entry) => {
          const Enrollment = entry.enrollment!;
          const key = `${entry.pluginId}:${entry.id}`;
          const id = ENROLLMENT_SETTING[key] ?? `account:${key}`;
          return (
            // A method with nothing to set up draws nothing, so no title either.
            <div
              key={id}
              className="has-[[data-setting]>div>:only-child]:hidden"
            >
              <SettingRow id={id} label={t(entry.titleKey)} wide>
                <Enrollment />
              </SettingRow>
            </div>
          );
        })}
    </>
  );
}

function ApiKeys({ info }: { info: UserInfo }) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const [keys, setKeys] = React.useState<ApiKey[] | null>(null);
  const [adding, setAdding] = React.useState(false);

  const load = React.useCallback(() => {
    getMyApiKeys()
      .then(({ apiKeys }) => setKeys(apiKeys))
      .catch(() => setKeys([]));
  }, []);
  React.useEffect(load, [load]);

  const revoke = async (key: ApiKey) => {
    const ok = await confirm({
      title: t("settings.account.revokeKeyConfirm", { name: key.name }),
      confirmLabel: t("settings.account.revokeKey"),
      destructive: true,
    });
    if (!ok) return;
    try {
      await deleteMyApiKey(key.id);
      setKeys((list) => list?.filter((entry) => entry.id !== key.id) ?? null);
      toast.success(t("settings.account.keyRevoked", { name: key.name }));
    } catch {
      toast.error(t("settings.account.keyRevokeFailed"));
    }
  };

  return (
    <SettingRow
      id="account.apiKeys"
      label={t("settings.account.apiKeys")}
      hint={t("settings.account.apiKeysHint")}
      help="apiKeys"
      wide
    >
      {keys?.length ? (
        <div
          className="flex flex-col gap-2"
          role="group"
          aria-label={t("settings.account.apiKeys")}
        >
          {keys.map((key) => (
            <ListRow
              boxed
              key={key.id}
              icon={<KeyIcon />}
              title={key.name}
              detail={[
                `${key.tokenPrefix}...`,
                key.expiresAt
                  ? t("settings.account.keyExpires", {
                      date: formatDate(key.expiresAt),
                    })
                  : t("settings.account.keyNoExpiry"),
                ...apiKeyAddresses(key),
              ].join(" | ")}
              menu={[
                {
                  id: "revoke",
                  label: t("settings.account.revokeKey"),
                  icon: <TrashIcon />,
                  danger: true,
                  onSelect: () => void revoke(key),
                },
              ]}
            />
          ))}
        </div>
      ) : (
        keys && (
          <Muted>
            {t(
              info.is_admin
                ? "settings.account.noKeys"
                : "settings.account.noKeysAskAdmin",
            )}
          </Muted>
        )
      )}
      {info.is_admin &&
        (adding ? (
          <NewApiKeyForm
            userId={info.userId}
            onDone={() => {
              setAdding(false);
              load();
            }}
          />
        ) : (
          <div>
            <AddButton
              onClick={() => setAdding(true)}
              label={t("settings.account.newKey")}
            />
          </div>
        ))}
    </SettingRow>
  );
}

function DeleteAccount() {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const [password, setPassword] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const run = async () => {
    if (!password.trim()) {
      setError(t("settings.account.deletePasswordNeeded"));
      return;
    }
    const ok = await confirm({
      title: t("settings.account.deleteAccount"),
      description: t("settings.account.deleteWarning"),
      confirmLabel: t("settings.account.deleteAccount"),
      destructive: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      await deleteAccount(password);
      await logoutUser().catch(() => {});
      window.location.reload();
    } catch (failure) {
      setError(apiErrorMessage(failure, t("settings.account.deleteFailed")));
      setBusy(false);
    }
  };

  return (
    <Block
      title={t("settings.account.deleteAccount")}
      description={t("settings.account.deleteHint")}
    >
      <SettingRow
        id="account.deleteAccount"
        label={t("settings.account.confirmWithPassword")}
        error={error}
      >
        <PasswordInput
          value={password}
          autoComplete="current-password"
          onChange={(event) => setPassword(event.target.value)}
        />
      </SettingRow>
      <FormActions>
        <Button variant="danger" disabled={busy} onClick={() => void run()}>
          <TrashIcon />
          {t("settings.account.deleteAccount")}
        </Button>
      </FormActions>
    </Block>
  );
}

/** Turns off the alert for yourself. Only there while the server sends it. */
function NewDeviceAlert() {
  const { t } = useTranslation();
  const [sent, setSent] = React.useState(false);
  React.useEffect(() => {
    getLoginRules()
      .then((rules) => setSent(rules?.newDeviceNotice === true))
      .catch(() => {});
  }, []);
  if (!sent) return null;
  const label = "features.login-security.settings.user.newDeviceNotice";
  return (
    <ServerSwitch
      id="account.newDevice"
      label={t(`${label}.label`)}
      hint={t(`${label}.description`)}
      fallback
      load={() =>
        getPluginUserSettings("login-security").then(
          (values) => values.newDeviceNotice !== false,
        )
      }
      save={(on) =>
        updatePluginUserSettings("login-security", { newDeviceNotice: on })
      }
    />
  );
}

/** Settings > Account. */
export default function AccountPlace() {
  const { t } = useTranslation();
  const [info, setInfo] = React.useState<UserInfo | null>(null);
  React.useEffect(() => {
    getUserInfo()
      .then(setInfo)
      .catch(() => {});
  }, []);
  // The desktop's own account has no password.
  const local = isElectron() && !info?.linked;
  // A linked desktop asks its own backend, which knows nothing of the
  // account's password, keys and sessions on the server.
  const onServer = !!info && !local && !info.linked;
  const canChangePassword =
    onServer && (!info.is_external || !!info.is_dual_auth);

  return (
    <PlaceBody>
      {info && <Profile info={info} />}
      {canChangePassword && <Password />}
      {!local && (
        <Block title={t("settings.account.signIn")}>
          {info?.linked ? (
            <SignInOnServer linked={info.linked} />
          ) : (
            <SignInMethods />
          )}
        </Block>
      )}
      <Block title={t("settings.account.access")}>
        {onServer && <ApiKeys info={info} />}
        <Advanced>
          {onServer && (
            <>
              <NewDeviceAlert />
              <Sessions userId={info.userId} />
              <SettingRow
                id="account.loginHistory"
                label={t("settings.account.loginHistory")}
                hint={t("settings.account.loginHistoryHint")}
                wide
              >
                <LoginHistory />
              </SettingRow>
            </>
          )}
          <CopiedPasswords />
        </Advanced>
      </Block>
      <YourData />
      <PlaceFields place="account" />
      {onServer && <DeleteAccount />}
    </PlaceBody>
  );
}
