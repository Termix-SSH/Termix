import { useTranslation } from "@/app-api";
import { Label } from "@/components/label";
import { LoadingState } from "@/components/loading-state";
import { Select } from "@/components/select";
import { kit } from "@/components/kit-looks";
import {
  BookmarkIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  ClockIcon,
  FileDirectoryIcon,
  TrashIcon,
} from "@/components/icons";
import type {
  TransferDestination,
  TransferMethodPreference,
  TransferMethodPreview,
} from "../api/transfer-api";
import { formatFileSize } from "../file-manager-utils";
import type { SSHHost } from "../host-types";
import { formatTruncatedDestination } from "./useTransferDestination";

export function DestinationShortcuts({
  host,
  shortcuts,
  onPick,
  onRemove,
}: {
  host: SSHHost;
  shortcuts: { id: number; name: string; path: string }[];
  onPick: (path: string) => void;
  onRemove: (path: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-1">
      <Label className="text-small font-strong text-fg-dim flex items-center gap-1">
        <BookmarkIcon className="size-3" />
        {t("fileManager.folderShortcuts")}
      </Label>
      <div
        role="group"
        aria-label={t("fileManager.folderShortcuts")}
        className={kit.lineBox}
      >
        {shortcuts.map((entry, i) => (
          <div
            key={entry.id}
            className={`flex min-w-0 items-stretch ${i < shortcuts.length - 1 ? kit.lineBottom : ""}`}
          >
            <button
              type="button"
              className={`min-w-0 flex-1 text-start px-3 py-2 hover:text-link ${kit.hoverSelected}`}
              onClick={() => onPick(entry.path)}
            >
              <span className="block truncate text-small font-strong">
                {entry.name}
              </span>
              <span
                className="block truncate text-small text-fg-dim font-mono"
                title={entry.path}
              >
                {formatTruncatedDestination(host.name || host.ip, entry.path)}
              </span>
            </button>
            <button
              type="button"
              className={`shrink-0 px-3 text-fg-dim hover:text-error ${kit.lineStart}`}
              title={t("fileManager.removeShortcut")}
              aria-label={t("fileManager.removeShortcut")}
              onClick={() => onRemove(entry.path)}
            >
              <TrashIcon className="size-icon" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

export function RecentDestinations({
  recents,
  collapsed,
  onToggle,
  hostName,
  onPick,
}: {
  recents: TransferDestination[];
  collapsed: boolean;
  onToggle: () => void;
  hostName: (hostId: number) => string;
  onPick: (hostId: number, path: string) => void;
}) {
  const { t } = useTranslation();
  const Chevron = collapsed ? ChevronRightIcon : ChevronDownIcon;
  return (
    <div className="flex flex-col gap-1">
      <button
        type="button"
        className="flex items-center gap-1 text-small font-strong text-fg-dim hover:text-fg"
        onClick={onToggle}
        aria-expanded={!collapsed}
      >
        <Chevron className="size-3 shrink-0" />
        <ClockIcon className="size-3 shrink-0" />
        {t("transfer.recentDestinations")}
        <span className="font-normal normal-case">({recents.length})</span>
      </button>
      {!collapsed && (
        <div className={kit.lineBox}>
          {recents.map((recent, i) => (
            <button
              key={recent.id}
              type="button"
              className={`w-full min-w-0 text-start px-3 py-2 hover:text-link ${kit.hoverSelected} ${i < recents.length - 1 ? kit.lineBottom : ""}`}
              title={`${hostName(recent.destHostId)}:${recent.destPathLabel || recent.destPath}`}
              onClick={() => onPick(recent.destHostId, recent.destPath)}
            >
              <span className="block truncate text-small font-strong">
                {formatTruncatedDestination(
                  hostName(recent.destHostId),
                  recent.destPathLabel || recent.destPath,
                )}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

interface BrowserProps {
  path: string;
  label: string;
  entries: { name: string; path: string }[];
  loading: boolean;
  status: "ok" | "not_found" | "error" | "idle";
  onUp: () => void;
  onInto: (path: string) => void;
}

function BrowserList({
  entries,
  loading,
  status,
  onInto,
}: Pick<BrowserProps, "entries" | "loading" | "status" | "onInto">) {
  const { t } = useTranslation();
  if (loading) {
    return (
      <LoadingState
        compact
        label={t("fileManager.connecting")}
        className="px-3 py-2"
      />
    );
  }
  const note = (text: string, tone = "text-fg-dim") => (
    <p className={`text-small px-3 py-2 ${tone}`}>{text}</p>
  );
  if (status === "not_found") {
    return note(t("transfer.browsePathWillBeCreated"));
  }
  if (status === "error") {
    return note(t("transfer.browsePathError"), "text-warn");
  }
  if (entries.length === 0) return note(t("fileManager.emptyFolder"));
  return entries.map((entry, i) => (
    <button
      key={entry.path}
      type="button"
      className={`flex w-full items-center gap-2 px-3 py-2 text-small hover:text-link ${kit.hoverSelected} ${i < entries.length - 1 ? kit.lineBottom : ""}`}
      onClick={() => onInto(entry.path)}
    >
      <FileDirectoryIcon className="size-icon shrink-0 text-warn" />
      <span className="truncate">{entry.name}</span>
    </button>
  ));
}

export function FolderBrowser({ path, label, onUp, ...list }: BrowserProps) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-1">
      <Label className="text-small font-strong text-fg-dim">
        {t("transfer.browseFolders")}
      </Label>
      <div
        role="group"
        aria-label={t("transfer.browseFolders")}
        className={kit.lineBox}
      >
        <div
          className={`flex min-w-0 items-center gap-2 px-2 py-1 ${kit.lineBottom}`}
        >
          <button
            type="button"
            className="flex items-center gap-1 text-small font-strong text-fg-dim hover:text-fg disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
            disabled={path === "/"}
            onClick={onUp}
          >
            <ChevronUpIcon className="size-icon" />
            {t("transfer.goUp")}
          </button>
          <span
            className="min-w-0 flex-1 truncate text-small font-mono text-fg-dim"
            title={path}
          >
            {label}
          </span>
        </div>
        <div className="max-h-form-label overflow-y-auto overflow-x-hidden">
          <BrowserList {...list} />
        </div>
      </div>
    </div>
  );
}

const METHOD_HINTS: Record<TransferMethodPreference, string> = {
  auto: "transfer.methodAutoHint",
  tar: "transfer.methodTarHint",
  item_sftp: "transfer.methodItemSftpHint",
};

function MethodPreviewBox({ preview }: { preview: TransferMethodPreview }) {
  const { t } = useTranslation();
  const { fileCount, totalBytes, largestFileBytes } = preview.summary;
  const totalSize = formatFileSize(totalBytes);
  return (
    <div
      className={`px-3 py-2 flex flex-col gap-1 ${kit.hoverFill} ${kit.lineBox}`}
    >
      <p className="text-small font-strong">
        {preview.resolvedMethod === "tar"
          ? t("transfer.methodPreviewWillUseTar")
          : t("transfer.methodPreviewWillUseItemSftp")}
      </p>
      <p className="text-small text-fg-dim">
        {t(`transfer.methodReason.${preview.reasonKey}`, {
          fileCount,
          totalSize,
          largestSize: formatFileSize(largestFileBytes),
        })}
      </p>
      <p className="text-small text-fg-dim">
        {t("transfer.methodPreviewScanSummary", { fileCount, totalSize })}
      </p>
      {preview.resolvedMethod === "item_sftp" && (
        <p className="text-small text-fg-dim">
          {t("transfer.methodItemSftpLimitation")}
        </p>
      )}
    </div>
  );
}

/** How a folder or several files travel, and what that would mean. */
export function TransferMethod({
  preference,
  onPreference,
  segments,
  onSegments,
  preview,
  loading,
  failed,
}: {
  preference: TransferMethodPreference;
  onPreference: (preference: TransferMethodPreference) => void;
  segments: string;
  onSegments: (segments: string) => void;
  preview: TransferMethodPreview | null;
  loading: boolean;
  failed: boolean;
}) {
  const { t } = useTranslation();
  return (
    <>
      <div className="flex flex-col gap-1">
        <Label className="text-small font-strong text-fg-dim">
          {t("transfer.methodLabel")}
        </Label>
        <div className="relative">
          <Select
            aria-label={t("transfer.methodLabel")}
            value={preference}
            onChange={(e) =>
              onPreference(e.target.value as TransferMethodPreference)
            }
            className="w-full"
          >
            <option value="auto">{t("transfer.methodAuto")}</option>
            <option value="tar">{t("transfer.methodTar")}</option>
            <option value="item_sftp">{t("transfer.methodItemSftp")}</option>
          </Select>
        </div>
        <p className="text-small text-fg-dim">{t(METHOD_HINTS[preference])}</p>
      </div>

      <div className="flex flex-col gap-1">
        <Label className="text-small font-strong text-fg-dim">
          {t("transfer.parallelSegmentsLabel")}
        </Label>
        <div className="relative">
          <Select
            aria-label={t("transfer.parallelSegmentsLabel")}
            value={segments}
            onChange={(e) => onSegments(e.target.value)}
            className="w-full"
          >
            <option value="auto">{t("transfer.methodAuto")}</option>
            {[1, 2, 3, 4].map((n) => (
              <option key={n} value={n.toString()}>
                {t("transfer.parallelSegmentsOption", { count: n })}
              </option>
            ))}
          </Select>
        </div>
        <p className="text-small text-fg-dim">
          {t("transfer.parallelSegmentsHint")}
        </p>
      </div>

      {loading && <LoadingState label={t("transfer.methodPreviewLoading")} />}
      {failed && (
        <p className="text-small text-warn">
          {t("transfer.methodPreviewError")}
        </p>
      )}
      {preview && !loading && <MethodPreviewBox preview={preview} />}
    </>
  );
}
