import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import type { CheckError } from "@/api/host-check-api";
import { Button } from "@/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/dialog";
import { CopyIcon, SyncIcon } from "@/components/icons";
import { Spinner } from "@/components/spinner";
import { StatusDot } from "@/components/status";
import { copyToClipboard } from "@/lib/clipboard";
import { isElectron } from "@/lib/electron";
import type { Host } from "@/types/ui-types";
import {
  checkRows,
  checkText,
  verdictText,
  type CheckRow,
} from "./check-words";
import { useCheckRuns, type CheckRuns } from "./use-check-runs";

const TARGETS = ["proxy", "jump", "host"] as const;

function useWords(runs: CheckRuns, running: string | null) {
  const { t } = useTranslation();
  const verdict = runs.through?.verdict ?? runs.base?.verdict ?? null;
  const rows = checkRows(
    t,
    [
      ...(runs.base?.results ?? []),
      ...(runs.through?.results ?? []),
      ...(runs.path?.results ?? []),
    ],
    verdict,
    running === "path",
  );
  const notes = [
    runs.base?.hidden && t("connectionCheck.note.hidden"),
    runs.base?.knock && t("connectionCheck.note.knock"),
    rows.some((row) => row.target === "proxy") &&
      t("connectionCheck.note.proxy"),
  ].filter((note): note is string => !!note);
  // A part that ended early says so instead of a cause.
  const cut = [runs.base, runs.through].find(
    (run) => run && run.state !== "running" && run.state !== "done",
  );
  const end = cut
    ? t(`connectionCheck.ended.${cut.state}`)
    : verdict && verdictText(t, verdict);
  return { rows, notes, end };
}

/** Says why a host does not connect, check by check. It never signs in to it. */
export function ConnectionCheckDialog({
  host,
  onClose,
}: {
  host: Host;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { runs, running, error, origin, start, stop } = useCheckRuns(host);
  const { rows, notes, end } = useWords(runs, running);
  const title = t("connectionCheck.title", { name: host.name || host.ip });
  const place = t(
    !isElectron()
      ? "connectionCheck.from.server"
      : origin === "remote"
        ? "connectionCheck.from.linked"
        : "connectionCheck.from.device",
  );

  const copy = async () => {
    const text = checkText(t, title, place, rows, [end ?? "", ...notes]);
    if (await copyToClipboard(text)) toast.success(t("common.copied"));
    else toast.error(t("connectionCheck.copyFailed"));
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="break-words">{title}</DialogTitle>
          <DialogDescription>{place}</DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-3">
          {TARGETS.map((target) => (
            <Results
              key={target}
              rows={rows.filter((row) => row.target === target)}
              heading={
                rows.some((row) => row.target !== "host") &&
                t(`connectionCheck.target.${target}`)
              }
            />
          ))}
          {running && (
            <p className="flex items-center gap-2 text-fg-dim">
              <Spinner decorative />
              {t(`connectionCheck.running.${running}`)}
            </p>
          )}
        </div>

        <div role="status" className="flex flex-col gap-2 empty:hidden">
          {error && <Problem error={error} />}
          {!running && !error && end && (
            <p className="font-strong break-words">{end}</p>
          )}
        </div>
        {notes.map((note) => (
          <p key={note} className="text-small text-fg-dim">
            {note}
          </p>
        ))}
        {!running && runs.base?.canGoThrough && !runs.through && (
          <p className="text-small text-fg-dim">
            {t("connectionCheck.note.through")}
          </p>
        )}

        <DialogFooter>
          {running ? (
            <Button onClick={stop}>{t("common.cancel")}</Button>
          ) : (
            <>
              {runs.base?.canGoThrough && !runs.through && (
                <Button variant="primary" onClick={() => void start("through")}>
                  {t("connectionCheck.through")}
                </Button>
              )}
              {canTrace(runs) && (
                <Button onClick={() => void start("path")}>
                  {t("connectionCheck.trace")}
                </Button>
              )}
              {rows.length > 0 && (
                <Button onClick={() => void copy()}>
                  <CopyIcon />
                  {t("connectionCheck.copy")}
                </Button>
              )}
              <Button onClick={() => void start("base")}>
                <SyncIcon />
                {t("connectionCheck.again")}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Only with an address to go to, and a ping that runs there. */
function canTrace({ base, path }: CheckRuns): boolean {
  return (
    !path &&
    base?.canTrace === true &&
    base.results.some(
      (result) => result.kind === "ping" && result.state !== "unavailable",
    )
  );
}

function Problem({ error }: { error: CheckError }) {
  const { t } = useTranslation();
  return (
    <p className="text-error">
      {error.reason ?? t(`connectionCheck.problem.${error.problem}`)}
    </p>
  );
}

function Results({
  rows,
  heading,
}: {
  rows: CheckRow[];
  heading: string | false;
}) {
  if (!rows.length) return null;
  return (
    <div className="flex flex-col gap-2">
      {heading && <h3 className="text-small text-fg-dim">{heading}</h3>}
      <ul className="flex flex-col gap-2">
        {rows.map((row) => (
          <li key={row.key} className="flex items-baseline gap-2">
            <StatusDot tone={row.tone} />
            <div className="min-w-0 flex-1 break-words">
              <span className="font-strong">{row.label}</span>{" "}
              <span className="text-fg-dim">{row.text}</span>
              {!!row.hops?.length && (
                <ol className="mt-1 flex flex-col font-mono text-small text-fg-dim">
                  {row.hops.map((hop, index) => (
                    <li key={index}>
                      {index + 1}. {hop}
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
