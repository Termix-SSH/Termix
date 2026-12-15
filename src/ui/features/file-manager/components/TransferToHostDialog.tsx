import { Input } from "@/components/input";
import { Label } from "@/components/label";
import { FormFooter } from "@/components/list-kit";
import { LoadingState } from "@/components/loading-state";
import { Select2 } from "@/components/select2";
import { InlineView } from "@/components/surface/surface-scope";
import {
  ArrowRightLeft,
  Bookmark,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  Folder,
  Trash2,
} from "lucide-react";
import { type TransferMethodPreference } from "../api/transfer-api";
import { formatFileSize } from "../file-manager-utils";

import {
  connectionLabel,
  formatTruncatedDestination,
  useTransferDestination,
  type TransferToHostDialogProps,
} from "./useTransferDestination";
export function TransferToHostDialog(props: TransferToHostDialogProps) {
  const {
    t,
    availableHosts,
    loadingHosts,
    selectedHostId,
    connectionErrors,
    destPath,
    setDestPath,
    shortcuts,
    recents,
    browsePath,
    browseEntries,
    browseLoading,
    browseStatus,
    destPathInputRef,
    methodPreference,
    setMethodPreference,
    parallelSegmentCount,
    setParallelSegmentCount,
    methodPreview,
    methodPreviewLoading,
    methodPreviewError,
    recentsCollapsed,
    setRecentsCollapsed,
    isArchiveTransfer,
    sourceLabel,
    selectedHost,
    selectedConnectionState,
    isHostReady,
    hostName,
    handleSelectDestination,
    handleHostChange,
    handleBrowseInto,
    handleBrowseUp,
    formatBrowsePathLabel,
    handleAddShortcut,
    handleRemoveShortcut,
    handleDestPathKeyDown,
    handleConfirm,
    open,
    onOpenChange,
    files,
    move,
  } = useTransferDestination(props);
  return (
    <InlineView
      open={open}
      onOpenChange={onOpenChange}
      icon={<ArrowRightLeft className="size-4" />}
      title={
        move
          ? files.length > 1
            ? t("transfer.moveItemsToHost", { count: files.length })
            : t("transfer.moveToHost")
          : files.length > 1
            ? t("transfer.copyItemsToHost", { count: files.length })
            : t("transfer.copyToHost")
      }
      footer={
        <FormFooter
          onCancel={() => onOpenChange(false)}
          cancelLabel={t("transfer.cancel")}
          onSave={() => void handleConfirm()}
          saveLabel={
            move ? t("transfer.confirmMove") : t("transfer.confirmCopy")
          }
          disabled={
            !selectedHost ||
            !destPath.trim() ||
            !isHostReady ||
            availableHosts.length === 0
          }
        />
      }
    >
      <p className="text-xs text-muted-foreground">{sourceLabel}</p>
      <div className="flex flex-col gap-4 py-2 max-h-[min(60vh,28rem)] overflow-y-auto overflow-x-hidden">
        {loadingHosts ? (
          <LoadingState compact label={t("fileManager.connecting")} />
        ) : availableHosts.length === 0 ? (
          <div className="border border-border bg-muted/10 p-3">
            <p className="text-xs font-semibold">
              {t("transfer.noHostsConnected")}
            </p>
            <p className="mt-1 text-[10px] text-muted-foreground">
              {t("transfer.noHostsConnectedHint")}
            </p>
          </div>
        ) : (
          <>
            {/* Destination host */}
            <div className="flex flex-col gap-1.5">
              <Label className="text-xs font-bold uppercase tracking-widest text-muted-foreground">
                {t("transfer.selectDestinationHost")}
              </Label>
              <div className="relative">
                <Select2
                  value={selectedHostId}
                  onChange={(e) => handleHostChange(e.target.value)}
                  className="w-full appearance-none px-2.5 py-1.5 text-xs bg-(--field) border border-border text-foreground outline-none focus:ring-1 focus:ring-ring pr-7"
                >
                  <option value="" disabled>
                    {t("transfer.selectDestinationHost")}
                  </option>
                  {availableHosts.map((host) => (
                    <option key={host.id} value={host.id.toString()}>
                      {host.name || host.ip}
                    </option>
                  ))}
                </Select2>
              </div>
              {selectedHost && (
                <p
                  className={`text-[10px] font-bold uppercase tracking-widest ${
                    isHostReady
                      ? "text-green-500"
                      : selectedConnectionState === "error"
                        ? "text-red-400"
                        : "text-muted-foreground"
                  }`}
                >
                  {connectionLabel(selectedConnectionState, t)}
                  {connectionErrors[selectedHost.id]
                    ? `: ${connectionErrors[selectedHost.id]}`
                    : ""}
                </p>
              )}
            </div>

            {/* Shortcuts */}
            {selectedHost && shortcuts.length > 0 && (
              <div className="flex flex-col gap-1.5">
                <Label className="text-xs font-bold uppercase tracking-widest text-muted-foreground flex items-center gap-1.5">
                  <Bookmark className="size-3" />
                  {t("fileManager.folderShortcuts")}
                </Label>
                <div className="border border-border">
                  {shortcuts.map((entry, i) => (
                    <div
                      key={entry.id}
                      className={`flex min-w-0 items-stretch ${i < shortcuts.length - 1 ? "border-b border-border" : ""}`}
                    >
                      <button
                        type="button"
                        className="min-w-0 flex-1 text-left px-3 py-2 hover:bg-accent-brand/10 hover:text-accent-brand transition-colors"
                        onClick={() =>
                          handleSelectDestination(selectedHost.id, entry.path)
                        }
                      >
                        <span className="block truncate text-xs font-semibold">
                          {entry.name}
                        </span>
                        <span
                          className="block truncate text-[10px] text-muted-foreground font-mono"
                          title={entry.path}
                        >
                          {formatTruncatedDestination(
                            selectedHost.name || selectedHost.ip,
                            entry.path,
                          )}
                        </span>
                      </button>
                      <button
                        type="button"
                        className="shrink-0 px-3 text-muted-foreground hover:text-red-400 border-l border-border transition-colors"
                        title={t("fileManager.removeShortcut")}
                        aria-label={t("fileManager.removeShortcut")}
                        onClick={() => void handleRemoveShortcut(entry.path)}
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Recent destinations */}
            {recents.length > 0 && (
              <div className="flex flex-col gap-1">
                <button
                  type="button"
                  className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-widest text-muted-foreground hover:text-foreground transition-colors"
                  onClick={() => setRecentsCollapsed((prev) => !prev)}
                  aria-expanded={!recentsCollapsed}
                >
                  {recentsCollapsed ? (
                    <ChevronRight className="size-3 shrink-0" />
                  ) : (
                    <ChevronDown className="size-3 shrink-0" />
                  )}
                  <Clock className="size-3 shrink-0" />
                  {t("transfer.recentDestinations")}
                  <span className="font-normal normal-case tracking-normal">
                    ({recents.length})
                  </span>
                </button>
                {!recentsCollapsed && (
                  <div className="border border-border">
                    {recents.map((recent, i) => (
                      <button
                        key={recent.id}
                        type="button"
                        className={`w-full min-w-0 text-left px-3 py-2 hover:bg-accent-brand/10 hover:text-accent-brand transition-colors ${i < recents.length - 1 ? "border-b border-border" : ""}`}
                        title={`${hostName(recent.destHostId)}:${recent.destPathLabel || recent.destPath}`}
                        onClick={() =>
                          handleSelectDestination(
                            recent.destHostId,
                            recent.destPath,
                          )
                        }
                      >
                        <span className="block truncate text-xs font-semibold">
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
            )}

            {/* Folder browser */}
            {selectedHost && isHostReady && (
              <div className="flex flex-col gap-1.5">
                <Label className="text-xs font-bold uppercase tracking-widest text-muted-foreground">
                  {t("transfer.browseFolders")}
                </Label>
                <div className="border border-border">
                  <div className="flex min-w-0 items-center gap-2 border-b border-border px-2 py-1.5">
                    <button
                      type="button"
                      className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-widest text-muted-foreground hover:text-foreground disabled:opacity-40 disabled:cursor-not-allowed transition-colors shrink-0"
                      disabled={browsePath === "/"}
                      onClick={handleBrowseUp}
                    >
                      <ChevronUp className="size-3.5" />
                      {t("transfer.goUp")}
                    </button>
                    <span
                      className="min-w-0 flex-1 truncate text-[10px] font-mono text-muted-foreground"
                      title={browsePath}
                    >
                      {formatBrowsePathLabel(browsePath)}
                    </span>
                  </div>
                  <div className="max-h-36 overflow-y-auto overflow-x-hidden">
                    {browseLoading ? (
                      <LoadingState
                        compact
                        label={t("fileManager.connecting")}
                        className="px-3 py-2"
                      />
                    ) : browseStatus === "not_found" ? (
                      <p className="text-[10px] text-muted-foreground px-3 py-2">
                        {t("transfer.browsePathWillBeCreated")}
                      </p>
                    ) : browseStatus === "error" ? (
                      <p className="text-[10px] text-warning px-3 py-2">
                        {t("transfer.browsePathError")}
                      </p>
                    ) : browseEntries.length === 0 ? (
                      <p className="text-[10px] text-muted-foreground px-3 py-2">
                        {t("fileManager.emptyFolder")}
                      </p>
                    ) : (
                      browseEntries.map((entry, i) => (
                        <button
                          key={entry.path}
                          type="button"
                          className={`flex w-full items-center gap-2 px-3 py-2 text-xs hover:bg-accent-brand/10 hover:text-accent-brand transition-colors ${i < browseEntries.length - 1 ? "border-b border-border" : ""}`}
                          onClick={() => handleBrowseInto(entry.path)}
                        >
                          <Folder className="size-3.5 shrink-0 text-yellow-500" />
                          <span className="truncate">{entry.name}</span>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Destination path input */}
            <div className="flex flex-col gap-1.5">
              <Label className="text-xs font-bold uppercase tracking-widest text-muted-foreground">
                {t("transfer.destinationPath")}
              </Label>
              <Input
                ref={destPathInputRef}
                value={destPath}
                onChange={(e) => setDestPath(e.target.value)}
                onKeyDown={handleDestPathKeyDown}
                placeholder="/home/user"
                disabled={!selectedHost}
                className="rounded-none bg-muted/50 border-border font-mono text-xs"
              />
              {isArchiveTransfer && (
                <p className="text-[10px] text-muted-foreground">
                  {t("transfer.destMustBeDirectory")}
                </p>
              )}
            </div>

            {/* Bookmark button */}
            {selectedHost && destPath.trim() && (
              <button
                type="button"
                className="flex items-center gap-1.5 self-start text-[10px] font-bold uppercase tracking-widest text-muted-foreground hover:text-accent-brand transition-colors border border-border px-2.5 py-1.5 hover:border-accent-brand/40 hover:bg-accent-brand/10"
                onClick={() => void handleAddShortcut()}
              >
                <Bookmark className="size-3" />
                {t("fileManager.addToShortcuts")}
              </button>
            )}

            {/* Transfer method + parallel lanes (archive transfers only) */}
            {isArchiveTransfer && (
              <>
                <div className="flex flex-col gap-1.5">
                  <Label className="text-xs font-bold uppercase tracking-widest text-muted-foreground">
                    {t("transfer.methodLabel")}
                  </Label>
                  <div className="relative">
                    <Select2
                      value={methodPreference}
                      onChange={(e) =>
                        setMethodPreference(
                          e.target.value as TransferMethodPreference,
                        )
                      }
                      className="w-full appearance-none px-2.5 py-1.5 text-xs bg-(--field) border border-border text-foreground outline-none focus:ring-1 focus:ring-ring pr-7"
                    >
                      <option value="auto">{t("transfer.methodAuto")}</option>
                      <option value="tar">{t("transfer.methodTar")}</option>
                      <option value="item_sftp">
                        {t("transfer.methodItemSftp")}
                      </option>
                    </Select2>
                  </div>
                  <p className="text-[10px] text-muted-foreground">
                    {methodPreference === "auto"
                      ? t("transfer.methodAutoHint")
                      : methodPreference === "tar"
                        ? t("transfer.methodTarHint")
                        : t("transfer.methodItemSftpHint")}
                  </p>
                </div>

                <div className="flex flex-col gap-1.5">
                  <Label className="text-xs font-bold uppercase tracking-widest text-muted-foreground">
                    {t("transfer.parallelSegmentsLabel")}
                  </Label>
                  <div className="relative">
                    <Select2
                      value={parallelSegmentCount}
                      onChange={(e) => setParallelSegmentCount(e.target.value)}
                      className="w-full appearance-none px-2.5 py-1.5 text-xs bg-(--field) border border-border text-foreground outline-none focus:ring-1 focus:ring-ring pr-7"
                    >
                      <option value="auto">{t("transfer.methodAuto")}</option>
                      {[1, 2, 3, 4].map((n) => (
                        <option key={n} value={n.toString()}>
                          {t("transfer.parallelSegmentsOption", { count: n })}
                        </option>
                      ))}
                    </Select2>
                  </div>
                  <p className="text-[10px] text-muted-foreground">
                    {t("transfer.parallelSegmentsHint")}
                  </p>
                </div>

                {methodPreviewLoading && (
                  <LoadingState label={t("transfer.methodPreviewLoading")} />
                )}
                {methodPreviewError && (
                  <p className="text-[10px] text-warning">
                    {t("transfer.methodPreviewError")}
                  </p>
                )}
                {methodPreview && !methodPreviewLoading && (
                  <div className="border border-border bg-muted/10 px-3 py-2 flex flex-col gap-1">
                    <p className="text-[10px] font-bold uppercase tracking-widest">
                      {methodPreview.resolvedMethod === "tar"
                        ? t("transfer.methodPreviewWillUseTar")
                        : t("transfer.methodPreviewWillUseItemSftp")}
                    </p>
                    <p className="text-[10px] text-muted-foreground">
                      {t(`transfer.methodReason.${methodPreview.reasonKey}`, {
                        fileCount: methodPreview.summary.fileCount,
                        totalSize: formatFileSize(
                          methodPreview.summary.totalBytes,
                        ),
                        largestSize: formatFileSize(
                          methodPreview.summary.largestFileBytes,
                        ),
                      })}
                    </p>
                    <p className="text-[10px] text-muted-foreground">
                      {t("transfer.methodPreviewScanSummary", {
                        fileCount: methodPreview.summary.fileCount,
                        totalSize: formatFileSize(
                          methodPreview.summary.totalBytes,
                        ),
                      })}
                    </p>
                    {methodPreview.resolvedMethod === "item_sftp" && (
                      <p className="text-[10px] text-muted-foreground">
                        {t("transfer.methodItemSftpLimitation")}
                      </p>
                    )}
                  </div>
                )}
              </>
            )}

            <p className="text-[10px] text-muted-foreground">
              {t("transfer.jumpHostLimitation")}
            </p>
          </>
        )}
      </div>
    </InlineView>
  );
}
