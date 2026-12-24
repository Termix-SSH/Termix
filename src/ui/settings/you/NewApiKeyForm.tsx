import "@/i18n/parts/own-settings";
import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/button";
import { Input } from "@/components/input";
import { CopyIcon } from "@/components/icons";
import { FormActions, FormRow } from "@/components/form-row";
import { ToolbarSelect } from "@/components/panel-layout";
import { Textarea } from "@/components/textarea";
import { Checkbox } from "@/components/checkbox";
import { copyToClipboard } from "@/lib/clipboard";
import { ApiError } from "@/api/client";
import { createApiKey } from "@/api/user-management-api";

const SCOPES = ["read", "operations:read", "operations:run", "full"] as const;
const SCOPE_LABEL: Record<(typeof SCOPES)[number], string> = {
  read: "settings.account.scopeReadAll",
  "operations:read": "settings.account.scopeRead",
  "operations:run": "settings.account.scopeRun",
  full: "settings.account.scopeFull",
};

/**
 * Makes a key. The token shows once, then never again. With `users` an
 * admin picks whose key it is.
 */
export function NewApiKeyForm({
  userId,
  users,
  onCreated,
  onDone,
}: {
  userId: string;
  users?: { id: string; username: string }[];
  onCreated?: () => void;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const [owner, setOwner] = React.useState(userId);
  const [never, setNever] = React.useState(false);
  const [name, setName] = React.useState("");
  const [scope, setScope] = React.useState<(typeof SCOPES)[number]>("read");
  const [expiry, setExpiry] = React.useState("");
  const [addresses, setAddresses] = React.useState("");
  const [addressError, setAddressError] = React.useState<string | null>(null);
  const [token, setToken] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const create = async () => {
    if (!name.trim()) {
      setError(t("settings.account.keyNameNeeded"));
      return;
    }
    setBusy(true);
    const allowedAddresses = addresses.split("\n").filter((a) => a.trim());
    try {
      const created = await createApiKey(
        name.trim(),
        owner,
        // Blank keeps the server's 90 days.
        never ? null : expiry ? new Date(expiry).toISOString() : undefined,
        [scope],
        ...(allowedAddresses.length ? [{ allowedAddresses }] : []),
      );
      setToken(created.token);
      onCreated?.();
      setError(null);
    } catch (failure) {
      const code = failure instanceof ApiError ? failure.code : undefined;
      if (code === "INVALID_ADDRESS") {
        setAddressError(t("settings.addressInvalid"));
      } else {
        setError(t("settings.account.keyCreateFailed"));
      }
    } finally {
      setBusy(false);
    }
  };

  if (token) {
    return (
      <div className="flex flex-col gap-3">
        <FormRow
          label={t("settings.account.newKeyToken")}
          hint={t("settings.account.newKeyOnce")}
        >
          <div className="flex items-center gap-2">
            <Input readOnly value={token} className="font-mono" />
            <Button
              aria-label={t("common.copy")}
              onClick={() => {
                copyToClipboard(token, { secret: true });
                toast.info(t("settings.account.copied"));
              }}
            >
              <CopyIcon />
            </Button>
          </div>
        </FormRow>
        <FormActions>
          <Button variant="primary" onClick={onDone}>
            {t("settings.account.done")}
          </Button>
        </FormActions>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <FormRow
        label={t("settings.account.keyName")}
        htmlFor="new-key-name"
        error={error}
      >
        <Input
          id="new-key-name"
          autoFocus
          value={name}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => event.key === "Enter" && void create()}
        />
      </FormRow>
      {users && (
        <FormRow label={t("settings.account.keyOwner")}>
          <ToolbarSelect
            value={owner}
            onChange={setOwner}
            label={t("settings.account.keyOwner")}
            options={users.map((user) => ({
              value: user.id,
              label: user.username,
            }))}
          />
        </FormRow>
      )}
      <FormRow
        label={t("settings.account.keyScope")}
        hint={
          scope.startsWith("operations:")
            ? t("settings.account.scopeHint")
            : undefined
        }
      >
        <ToolbarSelect
          value={scope}
          onChange={setScope}
          label={t("settings.account.keyScope")}
          options={SCOPES.map((value) => ({
            value,
            label: t(SCOPE_LABEL[value]),
          }))}
        />
      </FormRow>
      <FormRow
        label={t("settings.account.keyExpiry")}
        htmlFor="new-key-expiry"
        hint={t("settings.account.keyExpiryHint")}
      >
        <div className="flex flex-wrap items-center gap-3">
          <Input
            id="new-key-expiry"
            type="date"
            value={never ? "" : expiry}
            disabled={never}
            onChange={(event) => setExpiry(event.target.value)}
            className="w-auto"
          />
          <label className="flex items-center gap-2 text-normal">
            <Checkbox
              checked={never}
              onCheckedChange={(on) => setNever(on === true)}
            />
            {t("settings.account.keyNeverExpires")}
          </label>
        </div>
      </FormRow>
      <FormRow
        label={t("settings.account.keyAddresses")}
        htmlFor="new-key-addresses"
        hint={t("settings.account.keyAddressesHint")}
        error={addressError}
      >
        <Textarea
          id="new-key-addresses"
          rows={2}
          value={addresses}
          spellCheck={false}
          placeholder="10.0.0.0/8"
          className="font-mono resize-y"
          onChange={(event) => {
            setAddresses(event.target.value);
            setAddressError(null);
          }}
        />
      </FormRow>
      <FormActions>
        <Button variant="primary" disabled={busy} onClick={() => void create()}>
          {t("settings.account.createKey")}
        </Button>
        <Button variant="ghost" onClick={onDone}>
          {t("common.cancel")}
        </Button>
      </FormActions>
    </div>
  );
}
