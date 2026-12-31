import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  getScanInfo,
  scanErrorCode,
  startScan,
  stopScan,
} from "@/api/host-scan-api";
import { Button } from "@/components/button";
import { EmptyState } from "@/components/empty-state";
import { FormPage } from "@/components/form-page";
import { ErrorLine } from "@/components/form-row";
import { SearchIcon, ServerIcon } from "@/components/icons";
import { LoadingState } from "@/components/loading-state";
import { SectionCard } from "@/components/section-card";
import { Table } from "@/components/table";
import { useIsMobile } from "@/hooks/use-mobile";
import { usePermissions } from "@/hooks/use-permissions";
import { getErrorMessage } from "@/lib/error-message";
import { runVisibleInterval } from "@/lib/visible-interval";
import type { ScanInfo, ScanRun } from "@/types/host-scan";
import { scanColumns, scanStatus } from "./scan-columns";
import { canAdd, parsePorts } from "./scan-input";
import { ScanAddSection } from "./ScanAddSection";
import { ScanTarget } from "./ScanTarget";
import { useScanAdd } from "./use-scan-add";

const POLL_MS = 1000;
const DEFAULT_PORTS = "22, 3389, 5900";

/** Scans a network for SSH, RDP and VNC and adds what it finds. */
export function ScanView({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const mobile = useIsMobile();
  const { has } = usePermissions();
  const [info, setInfo] = useState<ScanInfo | null>(null);
  const [run, setRun] = useState<ScanRun | null>(null);
  const [range, setRange] = useState("");
  const [ports, setPorts] = useState(DEFAULT_PORTS);
  const [via, setVia] = useState("");
  const [error, setError] = useState("");
  const [starting, setStarting] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const filled = useRef(false);

  const load = useCallback(async () => {
    try {
      const next = await getScanInfo();
      setError("");
      setInfo(next);
      setRun(next.run);
      // The last scan, or the first own network, fills the form once.
      if (filled.current) return;
      filled.current = true;
      setRange(next.run?.range ?? next.suggestions[0] ?? "");
      if (next.run) {
        setPorts(next.run.ports.join(", "));
        setVia(next.run.viaHostId ? String(next.run.viaHostId) : "");
      }
    } catch (failure) {
      setError(getErrorMessage(failure, t("networkScan.error.failed")));
    }
  }, [t]);

  useEffect(() => void load(), [load]);

  const running = run?.state === "running";
  useEffect(() => {
    if (!running) return;
    return runVisibleInterval(() => void load(), POLL_MS);
  }, [running, load]);

  const start = async () => {
    setStarting(true);
    setError("");
    try {
      setRun(
        await startScan({
          range: range.trim(),
          ports: parsePorts(ports),
          viaHostId: via ? Number(via) : null,
        }),
      );
      setPicked(new Set());
    } catch (failure) {
      const code = scanErrorCode(failure);
      setError(
        code
          ? t(`networkScan.error.${code}`)
          : getErrorMessage(failure, t("networkScan.error.failed")),
      );
    } finally {
      setStarting(false);
    }
  };

  const stop = async () => {
    await stopScan().catch(() => {});
    await load();
  };

  const rows = run?.rows ?? [];
  const addable = rows.filter(canAdd);
  const chosen = addable.filter((row) => picked.has(row.address));
  const adding = useScanAdd(chosen, async () => {
    setPicked(new Set());
    await load();
  });
  const columns = scanColumns(t);

  const status = scanStatus(run, t);

  const problem =
    error ||
    (run?.state === "failed" && run.error
      ? t(`networkScan.error.${run.error}`)
      : "");

  return (
    <FormPage
      title={t("networkScanForm.title")}
      subPage
      onCancel={onClose}
      status={status && <span className="truncate text-fg-dim">{status}</span>}
      actions={
        running ? (
          <Button onClick={() => void stop()}>
            {t("networkScanForm.stop")}
          </Button>
        ) : (
          <Button
            variant="primary"
            busy={starting}
            disabled={!info || !range.trim()}
            onClick={() => void start()}
          >
            {t("networkScanForm.scan")}
          </Button>
        )
      }
      end={
        <Button variant="ghost" onClick={onClose}>
          {t("common.close")}
        </Button>
      }
    >
      {!info && !error && <LoadingState />}
      {problem && <ErrorLine>{problem}</ErrorLine>}
      <ScanTarget
        info={info}
        range={range}
        onRange={setRange}
        ports={ports}
        onPorts={setPorts}
        via={via}
        onVia={setVia}
      />

      {run && (
        <SectionCard title={t("networkScanForm.found")} icon={<SearchIcon />}>
          <Table
            columns={
              mobile
                ? columns.filter(({ id }) =>
                    ["address", "protocols", "saved"].includes(id),
                  )
                : columns
            }
            rows={rows}
            rowKey={(row) => row.address}
            label={t("networkScanForm.found")}
            selected={has("hosts.create") ? picked : undefined}
            onSelectedChange={setPicked}
            state={
              running ? (
                <LoadingState />
              ) : (
                <EmptyState
                  icon={ServerIcon}
                  title={t("networkScanForm.nothing")}
                  hint={t("networkScanForm.nothingHint")}
                />
              )
            }
          />
        </SectionCard>
      )}

      {addable.length > 0 && has("hosts.create") && (
        <ScanAddSection form={adding} count={chosen.length} />
      )}
    </FormPage>
  );
}
