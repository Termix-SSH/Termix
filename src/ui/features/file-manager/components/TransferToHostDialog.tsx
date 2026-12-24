import { Input } from "@/components/input";
import { Label } from "@/components/label";
import { HostPickerView } from "@/components/host-picker";
import { SectionCard } from "@/components/section-card";
import { FormRow, FormFooter } from "@/components/form-row";
import { LoadingState } from "@/components/loading-state";
import { Select } from "@/components/select";
import { InlineView } from "@/components/surface/surface-scope";
import {
  ArrowSwitchIcon,
  BookmarkIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  ClockIcon,
  FileDirectoryIcon,
  TrashIcon,
} from "@/components/icons";
import { type TransferMethodPreference } from "../api/transfer-api";
import { formatFileSize } from "../file-manager-utils";

import {
  connectionLabel,
  formatTruncatedDestination,
  useTransferDestination,
  type TransferToHostDialogProps,
} from "./useTransferDestination";
import { kit } from "@/components/kit-looks";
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
      icon={<ArrowSwitchIcon className="size-4" />}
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
      <p className="text-small text-fg-dim">{sourceLabel}</p>
      <div className="flex flex-col gap-4 py-2 max-h-form-pane overflow-y-auto overflow-x-hidden">
        {loadingHosts ? (
          <LoadingState compact label={t("fileManager.connecting")} />
        ) : availableHosts.length === 0 ? (
          <div className={`p-3 ${kit.hoverFill} ${kit.lineBox}`}>
            <p className="text-small font-strong">
              {t("transfer.noHostsConnected")}
            </p>
            <p className="mt-1 text-small text-fg-dim">
              {t("transfer.noHostsConnectedHint")}
            </p>
          </div>
        ) : (
          <>
            <SectionCard title={t("transfer.selectDestinationHost")}>
              <HostPickerView
                single
                label={t("transfer.selectDestinationHost")}
                hosts={availableHosts.map((host) => ({
                  id: String(host.id),
                  name: host.name ?? "",
                  ip: host.ip,
                  folder: host.folder,
                }))}
                value={selectedHostId ? [Number(selectedHostId)] : []}
                onChange={(ids) => handleHostChange(String(ids[0]))}
              />
              {selectedHost && (
                <p
                  className={`text-small font-strong ${
                    isHostReady
                      ? "text-ok"
                      : selectedConnectionState === "error"
                        ? "text-error"
                        : "text-fg-dim"
                  }`}
                >
                  {connectionLabel(selectedConnectionState, t)}
                  {connectionErrors[selectedHost.id]
                    ? `: ${connectionErrors[selectedHost.id]}`
                    : ""}
                </p>
              )}
            </SectionCard>
            <SectionCard title={t("transfer.destinationPath")}>
              {/* Shortcuts */}
              {selectedHost && shortcuts.length > 0 && (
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
                          onClick={() =>
                            handleSelectDestination(selectedHost.id, entry.path)
                          }
                        >
                          <span className="block truncate text-small font-strong">
                            {entry.name}
                          </span>
                          <span
                            className="block truncate text-small text-fg-dim font-mono"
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
                          className={`shrink-0 px-3 text-fg-dim hover:text-error ${kit.lineStart}`}
                          title={t("fileManager.removeShortcut")}
                          aria-label={t("fileManager.removeShortcut")}
                          onClick={() => void handleRemoveShortcut(entry.path)}
                        >
                          <TrashIcon className="size-icon" />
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
                    className="flex items-center gap-1 text-small font-strong text-fg-dim hover:text-fg"
                    onClick={() => setRecentsCollapsed((prev) => !prev)}
                    aria-expanded={!recentsCollapsed}
                  >
                    {recentsCollapsed ? (
                      <ChevronRightIcon className="size-3 shrink-0" />
                    ) : (
                      <ChevronDownIcon className="size-3 shrink-0" />
                    )}
                    <ClockIcon className="size-3 shrink-0" />
                    {t("transfer.recentDestinations")}
                    <span className="font-normal normal-case">
                      ({recents.length})
                    </span>
                  </button>
                  {!recentsCollapsed && (
                    <div className={kit.lineBox}>
                      {recents.map((recent, i) => (
                        <button
                          key={recent.id}
                          type="button"
                          className={`w-full min-w-0 text-start px-3 py-2 hover:text-link ${kit.hoverSelected} ${i < recents.length - 1 ? kit.lineBottom : ""}`}
                          title={`${hostName(recent.destHostId)}:${recent.destPathLabel || recent.destPath}`}
                          onClick={() =>
                            handleSelectDestination(
                              recent.destHostId,
                              recent.destPath,
                            )
                          }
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
              )}

              {/* Folder browser */}
              {selectedHost && isHostReady && (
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
                        disabled={browsePath === "/"}
                        onClick={handleBrowseUp}
                      >
                        <ChevronUpIcon className="size-icon" />
                        {t("transfer.goUp")}
                      </button>
                      <span
                        className="min-w-0 flex-1 truncate text-small font-mono text-fg-dim"
                        title={browsePath}
                      >
                        {formatBrowsePathLabel(browsePath)}
                      </span>
                    </div>
                    <div className="max-h-form-label overflow-y-auto overflow-x-hidden">
                      {browseLoading ? (
                        <LoadingState
                          compact
                          label={t("fileManager.connecting")}
                          className="px-3 py-2"
                        />
                      ) : browseStatus === "not_found" ? (
                        <p className="text-small text-fg-dim px-3 py-2">
                          {t("transfer.browsePathWillBeCreated")}
                        </p>
                      ) : browseStatus === "error" ? (
                        <p className="text-small text-warn px-3 py-2">
                          {t("transfer.browsePathError")}
                        </p>
                      ) : browseEntries.length === 0 ? (
                        <p className="text-small text-fg-dim px-3 py-2">
                          {t("fileManager.emptyFolder")}
                        </p>
                      ) : (
                        browseEntries.map((entry, i) => (
                          <button
                            key={entry.path}
                            type="button"
                            className={`flex w-full items-center gap-2 px-3 py-2 text-small hover:text-link ${kit.hoverSelected} ${i < browseEntries.length - 1 ? kit.lineBottom : ""}`}
                            onClick={() => handleBrowseInto(entry.path)}
                          >
                            <FileDirectoryIcon className="size-icon shrink-0 text-warn" />
                            <span className="truncate">{entry.name}</span>
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* Destination path input */}
              <FormRow
                label={t("transfer.destinationPath")}
                htmlFor="transfer-path"
              >
                <Input
                  id="transfer-path"
                  ref={destPathInputRef}
                  value={destPath}
                  onChange={(e) => setDestPath(e.target.value)}
                  onKeyDown={handleDestPathKeyDown}
                  placeholder="/home/user"
                  disabled={!selectedHost}
                  className={`font-mono text-small`}
                />
                {isArchiveTransfer && (
                  <p className="text-small text-fg-dim">
                    {t("transfer.destMustBeDirectory")}
                  </p>
                )}
              </FormRow>

              {/* Bookmark button */}
              {selectedHost && destPath.trim() && (
                <button
                  type="button"
                  className={`flex items-center gap-1 self-start text-small font-strong text-fg-dim hover:text-link px-2 py-1 ${kit.lineBox} ${kit.hoverSelected} ${kit.hoverPicked}`}
                  onClick={() => void handleAddShortcut()}
                >
                  <BookmarkIcon className="size-3" />
                  {t("fileManager.addToShortcuts")}
                </button>
              )}
            </SectionCard>
            {/* Transfer method + parallel lanes (archive transfers only) */}
            {isArchiveTransfer && (
              <>
                <div className="flex flex-col gap-1">
                  <Label className="text-small font-strong text-fg-dim">
                    {t("transfer.methodLabel")}
                  </Label>
                  <div className="relative">
                    <Select
                      aria-label={t("transfer.methodLabel")}
                      value={methodPreference}
                      onChange={(e) =>
                        setMethodPreference(
                          e.target.value as TransferMethodPreference,
                        )
                      }
                      className="w-full"
                    >
                      <option value="auto">{t("transfer.methodAuto")}</option>
                      <option value="tar">{t("transfer.methodTar")}</option>
                      <option value="item_sftp">
                        {t("transfer.methodItemSftp")}
                      </option>
                    </Select>
                  </div>
                  <p className="text-small text-fg-dim">
                    {methodPreference === "auto"
                      ? t("transfer.methodAutoHint")
                      : methodPreference === "tar"
                        ? t("transfer.methodTarHint")
                        : t("transfer.methodItemSftpHint")}
                  </p>
                </div>

                <div className="flex flex-col gap-1">
                  <Label className="text-small font-strong text-fg-dim">
                    {t("transfer.parallelSegmentsLabel")}
                  </Label>
                  <div className="relative">
                    <Select
                      aria-label={t("transfer.parallelSegmentsLabel")}
                      value={parallelSegmentCount}
                      onChange={(e) => setParallelSegmentCount(e.target.value)}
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

                {methodPreviewLoading && (
                  <LoadingState label={t("transfer.methodPreviewLoading")} />
                )}
                {methodPreviewError && (
                  <p className="text-small text-warn">
                    {t("transfer.methodPreviewError")}
                  </p>
                )}
                {methodPreview && !methodPreviewLoading && (
                  <div
                    className={`px-3 py-2 flex flex-col gap-1 ${kit.hoverFill} ${kit.lineBox}`}
                  >
                    <p className="text-small font-strong">
                      {methodPreview.resolvedMethod === "tar"
                        ? t("transfer.methodPreviewWillUseTar")
                        : t("transfer.methodPreviewWillUseItemSftp")}
                    </p>
                    <p className="text-small text-fg-dim">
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
                    <p className="text-small text-fg-dim">
                      {t("transfer.methodPreviewScanSummary", {
                        fileCount: methodPreview.summary.fileCount,
                        totalSize: formatFileSize(
                          methodPreview.summary.totalBytes,
                        ),
                      })}
                    </p>
                    {methodPreview.resolvedMethod === "item_sftp" && (
                      <p className="text-small text-fg-dim">
                        {t("transfer.methodItemSftpLimitation")}
                      </p>
                    )}
                  </div>
                )}
              </>
            )}

            <p className="text-small text-fg-dim">
              {t("transfer.jumpHostLimitation")}
            </p>
          </>
        )}
      </div>
    </InlineView>
  );
}
