import { useEffect, useMemo, useState } from "react";
import { KeyIcon, TrashIcon } from "@/components/icons";
import { toast } from "sonner";
import { Button } from "@/components/button";
import { Input } from "@/components/input";
import { Select } from "@/components/select";
import { useConfirm } from "@/components/surface/surface-hooks";
import { usePluginApi, useTranslation } from "@/app-api";
import {
  createWebAuthnApi,
  keyStepErrorText,
  onKeysChanged,
  type WebAuthnCredentialSummary,
  type WebAuthnUserVerification,
} from "./webauthn-api";

import { kit } from "@/components/kit-looks";
import { keyProblem, keyProblemText } from "@/auth/key-problems";
import { getUserInfo } from "@/api/auth-api";

/** Settings > Security: register and remove passkeys. */
export function PasskeyEnrollment() {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const pluginApi = usePluginApi();
  const api = useMemo(() => createWebAuthnApi(pluginApi), [pluginApi]);
  const [passkeys, setPasskeys] = useState<WebAuthnCredentialSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [name, setName] = useState("");
  const [userVerification, setUserVerification] =
    useState<WebAuthnUserVerification>("preferred");
  const [stepOnly, setStepOnly] = useState(false);

  useEffect(() => {
    // The server refuses a passkey alone for an account without a password.
    getUserInfo()
      .then((info) => setStepOnly(!!info.is_external && !info.is_dual_auth))
      .catch(() => {});
  }, []);

  useEffect(() => {
    const load = () =>
      void api
        .list()
        .then(setPasskeys)
        .catch(() => {});
    load();
    return onKeysChanged(load);
  }, [api]);

  async function add() {
    setLoading(true);
    try {
      await api.register(name || t("defaultName"), userVerification);
      setPasskeys(await api.list());
      setName("");
      toast.success(t("added"));
    } catch (e) {
      const text = keyStepErrorText(e, t, t("addFailed"));
      if (text) toast.error(text);
    } finally {
      setLoading(false);
    }
  }

  async function remove(id: string) {
    const ok = await confirm({
      title: t("deleteConfirm", {
        name: passkeys.find((item) => item.id === id)?.name ?? "",
      }),
      confirmLabel: t("common.delete"),
    });
    if (!ok) return;
    setLoading(true);
    try {
      await api.remove(id);
      setPasskeys((prev) => prev.filter((item) => item.id !== id));
      toast.success(t("deleted"));
    } catch (e) {
      const text = keyStepErrorText(e, t, t("deleteFailed"));
      if (text) toast.error(text);
    } finally {
      setLoading(false);
    }
  }

  const problem = keyProblem();
  return (
    <div className="flex flex-col gap-3">
      <span className="text-small text-fg-dim">
        {t(stepOnly ? "stepOnly" : "description")}
      </span>

      {problem ? (
        <p className="text-small text-fg-dim">{keyProblemText(problem, t)}</p>
      ) : (
        <>
          <div className="grid grid-cols-[1fr_auto] gap-2">
            <Input
              aria-label={t("namePlaceholder")}
              placeholder={t("namePlaceholder")}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="h-control text-small"
              disabled={loading}
            />
            <Select
              aria-label={t("userVerification")}
              value={userVerification}
              onChange={(e) =>
                setUserVerification(e.target.value as WebAuthnUserVerification)
              }
              className="w-compact-list"
              disabled={loading}
            >
              <option value="preferred">{t("uv.preferred")}</option>
              <option value="required">{t("uv.required")}</option>
              <option value="discouraged">{t("uv.discouraged")}</option>
            </Select>
          </div>
          <Button
            variant="outline"
            size="sm"
            className={`h-control text-small text-fg ${kit.pickedColor} ${kit.hoverSelected}`}
            onClick={add}
            disabled={loading}
          >
            <KeyIcon className="size-3" />
            {t("add")}
          </Button>
        </>
      )}

      <div
        className={`flex flex-col rounded-card ${kit.lineBox} ${kit.linesBetween}`}
      >
        {passkeys.length === 0 ? (
          <div className="py-4 text-center text-small text-fg-dim">
            {t("none")}
          </div>
        ) : (
          passkeys.map((passkey) => (
            <div
              key={passkey.id}
              className="flex items-center justify-between gap-2 px-2 py-2"
            >
              <div className="min-w-0 flex flex-col">
                <span className="text-small font-strong truncate">
                  {passkey.name}
                </span>
                <span className="text-small text-fg-dim truncate">
                  {passkey.backedUp
                    ? t("synced")
                    : passkey.deviceType === "singleDevice"
                      ? t("singleDevice")
                      : passkey.deviceType === "multiDevice"
                        ? t("multiDevice")
                        : t("unknownDevice")}
                </span>
              </div>
              <Button
                variant="ghost"
                size="icon"
                className="size-6 text-fg-dim hover:text-error"
                onClick={() => remove(passkey.id)}
                disabled={loading}
                aria-label={t("delete")}
              >
                <TrashIcon className="size-3" />
              </Button>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
