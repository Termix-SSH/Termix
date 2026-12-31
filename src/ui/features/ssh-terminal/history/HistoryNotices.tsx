import { useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Button } from "@/components/button";
import { Pane } from "@/components/pane";
import { usePluginApi, useTranslation } from "@/app-api";
import {
  cleanHistorySecrets,
  countHistorySecrets,
  getClientSettings,
} from "../terminal-api";

/** The list, under a note that history is paused and the offer to clean it. */
export function HistoryNotices({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const api = usePluginApi();
  const [paused, setPaused] = useState(false);
  const [secrets, setSecrets] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let gone = false;
    void getClientSettings(api)
      .then((settings) => !gone && setPaused(settings.user.pauseHistory))
      .catch(() => {});
    void countHistorySecrets(api)
      .then((count) => !gone && setSecrets(count))
      .catch(() => {});
    return () => {
      gone = true;
    };
  }, [api]);

  async function answer(action: "delete" | "keep") {
    setBusy(true);
    try {
      const deleted = await cleanHistorySecrets(api, action);
      setSecrets(0);
      if (action === "delete") {
        toast.success(t("history.deleted", { count: deleted }));
      }
    } catch {
      toast.error(t("history.clearFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {paused && (
        <Pane className="px-3 py-2 text-small text-fg-dim">
          {t("history.paused")}
        </Pane>
      )}
      {secrets > 0 && (
        <Pane
          edge={paused ? "top" : "none"}
          className="flex flex-wrap items-center gap-2 px-3 py-2 text-small"
        >
          <span className="min-w-0 flex-1 basis-list">
            {t("history.secretsFound", { count: secrets })}
          </span>
          <Button disabled={busy} onClick={() => void answer("delete")}>
            {t("history.secretsDelete", { count: secrets })}
          </Button>
          <Button
            variant="ghost"
            disabled={busy}
            onClick={() => void answer("keep")}
          >
            {t("history.secretsKeep")}
          </Button>
        </Pane>
      )}
      <Pane
        edge={paused || secrets > 0 ? "top" : "none"}
        className="flex min-h-0 flex-1 flex-col"
      >
        {children}
      </Pane>
    </>
  );
}
