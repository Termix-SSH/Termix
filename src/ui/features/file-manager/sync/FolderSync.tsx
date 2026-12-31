import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useSettings, useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { ArrowSwitchIcon } from "@/components/icons";
import { InlineView } from "@/components/surface/surface-scope";
import { useCarefulConfirm } from "@/components/surface/careful-confirm";
import {
  badIgnoreLine,
  ignoreLines,
} from "../../../../types/ignore-patterns.js";
import { getLocalHome } from "../lib/local-files";
import {
  clampTransferConcurrency,
  DEFAULT_TRANSFER_CONCURRENCY,
} from "../local-transfer-utils.ts";
import { deleteCount, deleteWarning, samePlan } from "./plan";
import { isSyncRunning, runSync } from "./run";
import {
  forgetPair,
  savedPairs,
  savePair,
  type SavedPair,
} from "./saved-pairs";
import {
  scan,
  ScanError,
  type Scan,
  type ScanProgress,
  type SyncHost,
  type SyncSetup,
} from "./scan";
import { SyncForm } from "./SyncForm";
import { SyncPreview } from "./SyncPreview";

const DEFAULT_IGNORE = ".DS_Store\nThumbs.db\ndesktop.ini\n";

/** Whether a preview leaves nothing to do. */
function isNothingToDo(plan: Scan["plan"] | undefined, deleting: boolean) {
  if (!plan) return true;
  if (plan.copies.length > 0 || plan.folders.length > 0) return false;
  return !deleting || plan.extras.length === 0;
}

/** What the running scan is doing, or false when none is. */
function scanStatus(
  busy: boolean,
  progress: ScanProgress | null,
  t: ReturnType<typeof useTranslation>["t"],
) {
  if (!busy) return false;
  return progress?.step === "hashing"
    ? t("sftpTransfer.sync.hashing", {
        done: progress.done,
        total: progress.total,
      })
    : t("sftpTransfer.sync.listing", { count: progress?.found ?? 0 });
}

/** Copies one folder over another in one direction, after a preview. */
export default function FolderSync({
  host,
  localPath,
  remotePath,
  onClose,
  onFinished,
}: {
  host: { sessionId: string; hostId: number; name: string };
  localPath: string;
  remotePath: string;
  onClose: () => void;
  /** Hears which folder changed, even after this view is gone. */
  onFinished: (setup: SyncSetup) => void;
}) {
  const { t } = useTranslation();
  const concurrency = clampTransferConcurrency(
    useSettings("user").values.transferConcurrency ??
      DEFAULT_TRANSFER_CONCURRENCY,
  );
  const [setup, setSetup] = useState<SyncSetup>({
    localPath,
    remotePath,
    direction: "toHost",
    compare: "time",
    ignore: DEFAULT_IGNORE,
    deleteExtra: false,
  });
  // Only a sync to the host deletes there.
  const deletesOn = { toHost: host.hostId, toComputer: null };
  const { confirm } = useCarefulConfirm(deletesOn[setup.direction]);
  const [pairs, setPairs] = useState(() => savedPairs(host.hostId));
  const [result, setResult] = useState<Scan | null>(null);
  const [allowed, setAllowed] = useState(false);
  const [movedOn, setMovedOn] = useState(false);
  const [progress, setProgress] = useState<ScanProgress | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const work = useRef<AbortController | null>(null);
  useEffect(() => () => work.current?.abort(), []);

  const badIgnore = badIgnoreLine(ignoreLines(setup.ignore));
  const ready =
    setup.localPath.trim() !== "" &&
    setup.remotePath.trim() !== "" &&
    badIgnore === null;

  const say = (problem: unknown) => {
    if (!(problem instanceof ScanError)) {
      return t("sftpTransfer.sync.failed.remote", { name: host.name });
    }
    const key = problem.problem === "failed" ? problem.side : problem.problem;
    return t(`sftpTransfer.sync.failed.${key}`, { name: host.name });
  };

  const fullHost = async (): Promise<SyncHost> => ({
    ...host,
    separator: (await getLocalHome()).separator,
  });

  /** Reads both folders. Null when it was stopped or failed, which it said. */
  const look = async (
    wanted: SyncSetup,
    before?: Scan,
  ): Promise<Scan | null> => {
    work.current?.abort();
    const controller = new AbortController();
    work.current = controller;
    setBusy(true);
    setError(null);
    try {
      return await scan(
        wanted,
        await fullHost(),
        controller.signal,
        setProgress,
        before,
      );
    } catch (problem) {
      if (!controller.signal.aborted) {
        setResult(null);
        setError(say(problem));
      }
      return null;
    } finally {
      if (work.current === controller) {
        setBusy(false);
        setProgress(null);
      }
    }
  };

  const preview = async (wanted: SyncSetup) => {
    setAllowed(false);
    setMovedOn(false);
    const found = await look(wanted);
    if (found) setResult(found);
  };

  const warning =
    result && setup.deleteExtra ? deleteWarning(result.plan) : null;
  const held = allowed ? null : warning;
  const deleting = setup.deleteExtra && held === null;
  const targetName =
    setup.direction === "toHost" ? host.name : t("sftpTransfer.thisComputer");
  const nothing = isNothingToDo(result?.plan, deleting);

  const start = async () => {
    if (!result) return;
    const wanted: SyncSetup = { ...setup, deleteExtra: deleting };
    let permanent = false;
    if (deleting && result.plan.extras.length > 0) {
      const sure = await confirm({
        title: t("sftpTransfer.sync.confirmDelete", {
          count: deleteCount(result.plan),
          name: targetName,
        }),
        description: t("sftpTransfer.sync.confirmTrash"),
        confirmLabel: t("sftpTransfer.sync.start"),
        ...(setup.direction === "toHost"
          ? {
              checkbox: {
                label: t("sftpTransfer.sync.skipTrash"),
                checkedDescription: t("sftpTransfer.sync.confirmPermanent"),
                onChange: (checked: boolean) => (permanent = checked),
              },
            }
          : {}),
      });
      if (!sure) return;
    }
    const target = await fullHost();
    if (isSyncRunning(wanted, target)) {
      toast.info(t("sftpTransfer.sync.busy"));
      return;
    }
    // Only what the preview showed is done, so look once more first.
    const now = await look(setup, result);
    if (!now) return;
    if (!samePlan(now.plan, result.plan)) {
      setAllowed(false);
      setMovedOn(true);
      setResult(now);
      return;
    }
    void runSync(wanted, target, now, { concurrency, permanent }).finally(() =>
      onFinished(wanted),
    );
    onClose();
  };

  const stop = () => {
    work.current?.abort();
    work.current = null;
    setBusy(false);
    setProgress(null);
  };

  const openPair = (pair: SavedPair) => {
    const { id: _id, hostId: _hostId, ...saved } = pair;
    setSetup(saved);
    void preview(saved);
  };

  const status = scanStatus(busy, progress, t);

  const save = () => {
    savePair(host.hostId, setup);
    setPairs(savedPairs(host.hostId));
    toast.success(t("sftpTransfer.sync.pairSaved"));
  };

  return (
    <InlineView
      open
      onOpenChange={(open) => {
        if (open) return;
        if (result) {
          stop();
          setResult(null);
        } else onClose();
      }}
      title={t("sftpTransfer.sync.title")}
      icon={<ArrowSwitchIcon />}
      scroll={!result}
      bare={!!result}
      status={result ? status || undefined : undefined}
      actions={
        result && (
          <>
            <Button disabled={busy} onClick={() => void preview(setup)}>
              {t("sftpTransfer.sync.again")}
            </Button>
            <Button
              variant="primary"
              busy={busy}
              disabled={nothing}
              onClick={() => void start()}
            >
              {t("sftpTransfer.sync.start")}
            </Button>
          </>
        )
      }
    >
      {result ? (
        <SyncPreview
          plan={result.plan}
          target={
            setup.direction === "toHost"
              ? `${host.name}: ${setup.remotePath}`
              : setup.localPath
          }
          deleting={deleting}
          held={held}
          onDeleteAnyway={() => setAllowed(true)}
          movedOn={movedOn}
        />
      ) : (
        <SyncForm
          hostName={host.name}
          setup={setup}
          onChange={(change) => {
            setError(null);
            setSetup((current) => ({ ...current, ...change }));
          }}
          pairs={pairs}
          onPair={openPair}
          onForget={(pair) => {
            forgetPair(pair.id);
            setPairs(savedPairs(host.hostId));
          }}
          badIgnore={badIgnore}
          error={error}
          disabled={busy}
          actions={
            <>
              <Button
                variant="primary"
                busy={busy}
                disabled={!ready}
                onClick={() => void preview(setup)}
              >
                {t("sftpTransfer.sync.preview")}
              </Button>
              {busy ? (
                <Button onClick={stop}>{t("sftpTransfer.sync.stop")}</Button>
              ) : (
                <Button disabled={!ready} onClick={save}>
                  {t("sftpTransfer.sync.savePair")}
                </Button>
              )}
              {status && (
                <span role="status" className="text-small text-fg-dim">
                  {status}
                </span>
              )}
            </>
          }
        />
      )}
    </InlineView>
  );
}
