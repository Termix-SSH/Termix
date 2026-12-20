import { useState } from "react";
import { FloatLine } from "@/components/float-line";
import { Button } from "@/components/button";
import { Spinner } from "@/components/spinner";
import { DotFillIcon, SyncIcon, XIcon } from "@/components/icons";
import { useOptionalConnectionLog } from "@/ssh/connection-log/ConnectionLogContext";
import { ConnectionLogList } from "@/ssh/connection-log/ConnectionLogList";
import { useTranslation } from "react-i18next";

/**
 * Where a remote session is, in one line at the top of its pane. Shown while
 * it connects and after it fails; the log opens under it.
 */
export function RemoteStatusLine({
  failed,
  text,
  title,
  onReconnect,
  action,
  onClose,
}: {
  failed: boolean;
  text: string;
  title?: string;
  onReconnect?: () => void;
  /** One more button, like Request access. */
  action?: { label: string; run: () => void };
  onClose?: () => void;
}) {
  const { t } = useTranslation();
  const logs = useOptionalConnectionLog()?.logs ?? [];
  const [logOpen, setLogOpen] = useState(false);
  return (
    <div className="pointer-events-none absolute inset-x-0 top-0 z-50 flex justify-center p-2">
      <FloatLine
        role="status"
        aria-live="polite"
        data-connection={failed ? "failed" : "connecting"}
        tone={failed ? "error" : "default"}
        className="pointer-events-auto w-dialog max-w-full"
        below={logOpen ? <ConnectionLogList logs={logs} /> : undefined}
      >
        {failed ? (
          <DotFillIcon className="shrink-0 text-error" />
        ) : (
          <Spinner decorative className="shrink-0" />
        )}
        <span className="min-w-0 flex-1 truncate" title={title ?? text}>
          {text}
        </span>
        {failed && onReconnect && (
          <Button size="sm" onClick={onReconnect}>
            <SyncIcon />
            {t("connection.reconnect")}
          </Button>
        )}
        {action && (
          <Button size="sm" onClick={action.run}>
            {action.label}
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          aria-expanded={logOpen}
          onClick={() => setLogOpen((open) => !open)}
        >
          {t("connection.log")}
        </Button>
        {failed && onClose && (
          <Button
            size="icon"
            variant="ghost"
            aria-label={t("common.close")}
            onClick={onClose}
          >
            <XIcon />
          </Button>
        )}
      </FloatLine>
    </div>
  );
}
