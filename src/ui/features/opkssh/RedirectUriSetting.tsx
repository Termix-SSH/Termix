import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { CopyIcon } from "@/components/icons";
import { copyToClipboard } from "@/lib/clipboard";
import { isElectron, localBackendPort } from "@/lib/electron";

const CALLBACK_PATH = "/plugin-api/opkssh/callback";

/**
 * The callback to register with the identity provider. The server builds it
 * from the address the terminal connects to: the page origin on the web, the
 * embedded backend in the desktop app.
 */
export function redirectUri(): string {
  if (isElectron()) {
    return `http://127.0.0.1:${localBackendPort()}${CALLBACK_PATH}`;
  }
  return `${window.location.origin}${CALLBACK_PATH}`;
}

export function RedirectUriSetting() {
  const { t } = useTranslation();
  const uri = redirectUri();

  return (
    <div className="flex flex-col gap-1">
      <span className="text-small font-strong">
        {t("settings.redirectUri.label")}
      </span>
      <div className="flex min-w-0 items-center gap-1">
        <code className="flex-1 min-w-0 truncate text-small font-mono text-fg-dim px-2 py-1">
          {uri}
        </code>
        <Button
          variant="ghost"
          size="sm"
          className="h-control w-control p-0 shrink-0 text-fg-dim hover:text-fg"
          title={t("common.copy")}
          aria-label={t("common.copy")}
          onClick={async () => {
            if (await copyToClipboard(uri)) toast.success(t("common.copied"));
            else toast.error(t("common.copyFailed"));
          }}
        >
          <CopyIcon className="size-3" />
        </Button>
      </div>
      <p className="text-small text-fg-dim">
        {t("settings.redirectUri.description")}
      </p>
    </div>
  );
}
