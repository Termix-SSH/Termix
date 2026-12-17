import { useEffect, useMemo, useState } from "react";
import { KeyIcon, TrashIcon } from "@/components/icons";
import { toast } from "sonner";
import { Button } from "@/components/button";
import { Input } from "@/components/input";
import { Select2 } from "@/components/select2";
import { useConfirm } from "@/components/surface/surface-scope";
import { usePluginApi, useTranslation } from "@/app-api";
import {
  createWebAuthnApi,
  type WebAuthnCredentialSummary,
  type WebAuthnUserVerification,
} from "./webauthn-api";

import { kit } from "@/components/kit-looks";
function apiErrorMessage(error: unknown, fallback: string): string {
  const data = (error as { response?: { data?: { error?: unknown } } })
    ?.response?.data;
  return typeof data?.error === "string" && data.error ? data.error : fallback;
}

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

  useEffect(() => {
    api
      .list()
      .then(setPasskeys)
      .catch(() => {});
  }, [api]);

  async function add() {
    setLoading(true);
    try {
      await api.register(name || t("defaultName"), userVerification);
      setPasskeys(await api.list());
      setName("");
      toast.success(t("added"));
    } catch (e) {
      toast.error(apiErrorMessage(e, t("addFailed")));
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
      toast.error(apiErrorMessage(e, t("deleteFailed")));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <span className="text-small text-fg-dim">{t("description")}</span>

      <div className="grid grid-cols-[1fr_auto] gap-2">
        <Input
          placeholder={t("namePlaceholder")}
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="h-control text-small"
          disabled={loading}
        />
        <Select2
          value={userVerification}
          onChange={(e) =>
            setUserVerification(e.target.value as WebAuthnUserVerification)
          }
          className={`h-control w-compact-list text-small px-2 outline-none ${kit.content} ${kit.lineBox} ${kit.focusRing}`}
          disabled={loading}
        >
          <option value="preferred">{t("uv.preferred")}</option>
          <option value="required">{t("uv.required")}</option>
          <option value="discouraged">{t("uv.discouraged")}</option>
        </Select2>
      </div>
      <Button
        variant="outline"
        size="sm"
        className={`h-control text-small text-accent hover:text-accent ${kit.pickedColor} ${kit.hoverSelected}`}
        onClick={add}
        disabled={loading}
      >
        <KeyIcon className="size-3" />
        {t("add")}
      </Button>

      <div className={`flex flex-col ${kit.lineBox} ${kit.linesBetween}`}>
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
