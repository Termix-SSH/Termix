import { Input } from "@/components/input";
import { HostPickerView } from "@/components/host-picker";
import { SectionCard } from "@/components/section-card";
import { FormRow, FormFooter } from "@/components/form-row";
import { LoadingState } from "@/components/loading-state";
import { InlineView } from "@/components/surface/surface-scope";
import { ArrowSwitchIcon, BookmarkIcon } from "@/components/icons";

import {
  connectionLabel,
  useTransferDestination,
  type TransferToHostDialogProps,
} from "./useTransferDestination";
import { kit } from "@/components/kit-looks";
import {
  DestinationShortcuts,
  FolderBrowser,
  RecentDestinations,
  TransferMethod,
} from "./transfer-dialog-parts";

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
              {selectedHost && shortcuts.length > 0 && (
                <DestinationShortcuts
                  host={selectedHost}
                  shortcuts={shortcuts}
                  onPick={(path) =>
                    handleSelectDestination(selectedHost.id, path)
                  }
                  onRemove={(path) => void handleRemoveShortcut(path)}
                />
              )}

              {recents.length > 0 && (
                <RecentDestinations
                  recents={recents}
                  collapsed={recentsCollapsed}
                  onToggle={() => setRecentsCollapsed((prev) => !prev)}
                  hostName={hostName}
                  onPick={handleSelectDestination}
                />
              )}

              {selectedHost && isHostReady && (
                <FolderBrowser
                  path={browsePath}
                  label={formatBrowsePathLabel(browsePath)}
                  entries={browseEntries}
                  loading={browseLoading}
                  status={browseStatus}
                  onUp={handleBrowseUp}
                  onInto={handleBrowseInto}
                />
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
            {isArchiveTransfer && (
              <TransferMethod
                preference={methodPreference}
                onPreference={setMethodPreference}
                segments={parallelSegmentCount}
                onSegments={setParallelSegmentCount}
                preview={methodPreview}
                loading={methodPreviewLoading}
                failed={!!methodPreviewError}
              />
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
