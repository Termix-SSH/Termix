import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import { IconButton } from "@/components/button";
import { CopyIcon } from "@/components/icons";
import { copyToClipboard } from "@/lib/clipboard";
import { serverCallbackUrl } from "@/lib/server-callback-url";

/** Both callbacks an identity provider may need to allow. */
export function RedirectUriSetting() {
  const { t } = useTranslation();
  const uris = [
    {
      label: t("settings.redirectUri.vaultLabel"),
      hint: t("settings.redirectUri.vaultHint"),
      uri: serverCallbackUrl("/plugin-api/vault/oidc/callback"),
    },
    {
      label: t("settings.redirectUri.stepCaLabel"),
      hint: t("settings.redirectUri.stepCaHint"),
      uri: serverCallbackUrl("/plugin-api/step-ca/callback"),
    },
  ];

  return (
    <div className="flex flex-col gap-3">
      {uris.map(({ label, hint, uri }) => (
        <div key={uri} className="flex flex-col gap-1">
          <span className="text-small font-strong">{label}</span>
          <div className="flex min-w-0 items-center gap-1">
            <code
              translate="no"
              className="flex-1 min-w-0 truncate text-small font-mono text-fg-dim px-2 py-1"
            >
              {uri}
            </code>
            <IconButton
              label={t("common.copy")}
              onClick={async () => {
                if (await copyToClipboard(uri)) {
                  toast.success(t("common.copied"));
                } else {
                  toast.error(t("common.copyFailed"));
                }
              }}
            >
              <CopyIcon />
            </IconButton>
          </div>
          <p className="text-small text-fg-dim">{hint}</p>
        </div>
      ))}
    </div>
  );
}
