import "@/i18n/parts/network-scan";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  addScannedHosts,
  getScanInfo,
  scanErrorCode,
  startScan,
  stopScan,
} from "@/api/host-scan-api";
import { Button } from "@/components/button";
import { EmptyState } from "@/components/empty-state";
import { Field, SelectField, TextField } from "@/components/form-fields";
import { FormPage } from "@/components/form-page";
import { ErrorLine } from "@/components/form-row";
import { GlobeIcon, SearchIcon, ServerIcon } from "@/components/icons";
import { LoadingState } from "@/components/loading-state";
import { SectionCard } from "@/components/section-card";
import { StatusDot } from "@/components/status";
import { Table, type TableColumn } from "@/components/table";
import { FolderPathPicker } from "@/hosts/FolderPathPicker";
import { HostParentPicker } from "@/hosts/HostParentPicker";
import { useCredentialOptions } from "@/hosts/editor/use-credential-options";
import { useFolderOptions } from "@/hosts/editor/use-folder-options";
import { useIsMobile } from "@/hooks/use-mobile";
import { usePermissions } from "@/hooks/use-permissions";
import { asLocalJob } from "@/jobs";
import { hostsChanged } from "@/lib/change-events";
import { desktopBridge } from "@/lib/desktop-bridge";
import { getErrorMessage } from "@/lib/error-message";
import { useShellController } from "@/shell/controller/ShellControllerProvider";
import type { ScanInfo, ScanRow, ScanRun } from "@/types/host-scan";

const POLL_MS = 1000;
const DEFAULT_PORTS = "22, 3389, 5900";

export const parsePorts = (text: string) =>
  text
    .split(/[\s,]+/)
    .filter(Boolean)
    .map(Number);

/** A machine can be added when it speaks something Termix connects with. */
export const canAdd = (row: ScanRow) =>
  !row.saved && row.ports.some((port) => port.protocol);

const protocols = (row: ScanRow) =>
  row.ports
    .map((port) =>
      port.protocol
        ? `${port.protocol.toUpperCase()} ${port.port}`
        : String(port.port),
    )
    .join(", ");

const banners = (row: ScanRow) =>
  row.ports
    .map((port) => port.banner)
    .filter(Boolean)
    .join(", ");

/** Scans a network for SSH, RDP and VNC and adds what it finds. */
export function ScanView({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const mobile = useIsMobile();
  const { has } = usePermissions();
  const { hosts } = useShellController();
  const credentials = useCredentialOptions();
  const { folderPaths, folderMeta } = useFolderOptions(hosts.list);
  const [info, setInfo] = useState<ScanInfo | null>(null);
  const [run, setRun] = useState<ScanRun | null>(null);
  const [range, setRange] = useState("");
  const [ports, setPorts] = useState(DEFAULT_PORTS);
  const [via, setVia] = useState("");
  const [error, setError] = useState("");
  const [starting, setStarting] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [folder, setFolder] = useState("");
  const [credentialId, setCredentialId] = useState("none");
  const [username, setUsername] = useState("");
  const [tags, setTags] = useState("");
  const [adding, setAdding] = useState(false);
  const filled = useRef(false);

  const load = useCallback(async () => {
    try {
      const next = await getScanInfo();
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
    const timer = window.setTimeout(() => void load(), POLL_MS);
    return () => window.clearTimeout(timer);
  }, [running, run, load]);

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
  const credential = credentials.find(({ id }) => id === credentialId);

  const add = async () => {
    setAdding(true);
    try {
      const result = await asLocalJob("jobs.title.hostImport", () =>
        addScannedHosts({
          addresses: chosen.map((row) => row.address),
          folder,
          tags: tags
            .split(",")
            .map((tag) => tag.trim())
            .filter(Boolean),
          credentialId: credential ? Number(credential.id) : null,
          username: username.trim(),
        }),
      );
      const summary = t("networkScanForm.added", { count: result.added });
      if (result.failed)
        toast.error(
          `${summary} ${t("networkScanForm.addFailed", { count: result.failed })}`,
        );
      else toast.success(summary);
      setPicked(new Set());
      hostsChanged.notify();
      await load();
    } catch (failure) {
      toast.error(getErrorMessage(failure, t("networkScanForm.addError")));
    } finally {
      setAdding(false);
    }
  };

  const columns: TableColumn<ScanRow>[] = [
    {
      id: "address",
      header: t("networkScanForm.address"),
      width: 140,
      sortValue: (row) => row.address,
      cell: (row) => <span className="font-mono">{row.address}</span>,
    },
    {
      id: "name",
      header: t("networkScanForm.name"),
      width: 180,
      sortValue: (row) => row.name,
      title: (row) => row.name ?? "",
      cell: (row) => row.name ?? "-",
    },
    {
      id: "protocols",
      header: t("networkScanForm.protocols"),
      width: 160,
      sortValue: protocols,
      title: protocols,
      cell: protocols,
    },
    {
      id: "banner",
      header: t("networkScanForm.banner"),
      minWidth: 140,
      sortValue: banners,
      title: banners,
      cell: (row) => banners(row) || "-",
    },
    {
      id: "saved",
      header: t("networkScanForm.saved"),
      width: 160,
      sortValue: (row) => row.saved?.name,
      title: (row) => row.saved?.name ?? "",
      cell: (row) =>
        row.saved ? (
          <span className="flex min-w-0 items-center gap-2">
            <StatusDot tone="ok" />
            <span className="min-w-0 truncate">{row.saved.name}</span>
          </span>
        ) : (
          t("networkScanForm.new")
        ),
    },
  ];

  const sshHosts = hosts.list.filter((host) => host.enableSsh);
  const percent = run?.total ? Math.floor((run.done / run.total) * 100) : 0;
  const status = !run
    ? ""
    : running
      ? t("networkScanForm.scanning", { percent, count: rows.length })
      : run.state === "failed"
        ? ""
        : t(
            run.state === "stopped"
              ? "networkScanForm.stopped"
              : "networkScanForm.finished",
            { count: rows.length },
          );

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
      <SectionCard title={t("networkScanForm.what")} icon={<GlobeIcon />}>
        <TextField
          label={t("networkScanForm.range")}
          hint={t(
            info?.inContainer && !via
              ? "networkScanForm.containerHint"
              : info?.allowPublic
                ? "networkScanForm.rangeHintPublic"
                : "networkScanForm.rangeHint",
          )}
          placeholder="192.168.1.0/24"
          value={range}
          onChange={setRange}
          mono
        />
        {!via && !!info?.suggestions.length && (
          <div className="flex flex-wrap gap-2">
            {info.suggestions.map((subnet) => (
              <Button key={subnet} onClick={() => setRange(subnet)}>
                {subnet}
              </Button>
            ))}
          </div>
        )}
        <TextField
          label={t("networkScanForm.ports")}
          value={ports}
          onChange={setPorts}
          mono
        />
        <Field
          label={t("networkScanForm.from")}
          hint={via ? t("networkScanForm.viaHint") : undefined}
        >
          <HostParentPicker
            value={via}
            onChange={setVia}
            hosts={sshHosts}
            emptyLabel={t(
              desktopBridge()
                ? "networkScanForm.thisComputer"
                : "networkScanForm.thisServer",
            )}
          />
        </Field>
      </SectionCard>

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
        <SectionCard
          title={t("networkScanForm.addTitle")}
          icon={<ServerIcon />}
        >
          <Field label={t("networkScanForm.folder")}>
            <FolderPathPicker
              value={folder}
              onChange={setFolder}
              folderPaths={folderPaths}
              folderMeta={folderMeta}
            />
          </Field>
          <SelectField
            label={t("networkScanForm.credential")}
            hint={t("networkScanForm.credentialHint")}
            value={credentialId}
            onChange={setCredentialId}
            options={[
              { value: "none", label: t("networkScanForm.noCredential") },
              ...credentials.map(({ id, name }) => ({
                value: id,
                label: name,
              })),
            ]}
          />
          <TextField
            label={t("networkScanForm.username")}
            placeholder={credential ? credential.username || undefined : "root"}
            value={username}
            onChange={setUsername}
          />
          <TextField
            label={t("networkScanForm.tags")}
            hint={t("networkScanForm.tagsHint")}
            value={tags}
            onChange={setTags}
          />
          <div>
            <Button
              variant="primary"
              busy={adding}
              disabled={!chosen.length}
              onClick={() => void add()}
            >
              {t("networkScanForm.add", { count: chosen.length })}
            </Button>
          </div>
        </SectionCard>
      )}
    </FormPage>
  );
}
