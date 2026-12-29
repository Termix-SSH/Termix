import {
  CopyIcon,
  FileDirectoryIcon,
  FileIcon,
  KebabHorizontalIcon,
  TrashIcon,
  UploadIcon,
} from "@/components/icons";
import { Button } from "@/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import { useRef } from "react";
import type { FileManagerToolbarProps } from "./FileManagerToolbar";

export function ToolButton({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Button
      variant="ghost"
      size="icon"
      title={label}
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
    >
      {children}
    </Button>
  );
}

/** New, upload, and what can be done with the picked files. */
export function ToolbarActions({
  t,
  compact,
  editLocked,
  selectedFiles,
  handleCreateNewFile,
  handleCreateNewFolder,
  handleFilesDropped,
  handleDeleteFiles,
  handleCopyFiles,
}: Pick<
  FileManagerToolbarProps,
  | "t"
  | "compact"
  | "editLocked"
  | "selectedFiles"
  | "handleCreateNewFile"
  | "handleCreateNewFolder"
  | "handleFilesDropped"
  | "handleDeleteFiles"
  | "handleCopyFiles"
>) {
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const named = (label: string) => ({
    size: compact ? ("icon" as const) : undefined,
    title: compact ? label : undefined,
    "aria-label": compact ? label : undefined,
  });
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button disabled={editLocked} {...named(t("fileManager.new"))}>
            <FileIcon />
            {!compact && t("fileManager.new")}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem onSelect={handleCreateNewFile}>
            <FileIcon />
            {t("fileManager.newFile")}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={handleCreateNewFolder}>
            <FileDirectoryIcon />
            {t("fileManager.newFolder")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Button
        onClick={() => uploadInputRef.current?.click()}
        disabled={editLocked}
        {...named(t("fileManager.upload"))}
      >
        <UploadIcon />
        {!compact && t("fileManager.upload")}
      </Button>
      <input
        ref={uploadInputRef}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          if (e.target.files) handleFilesDropped(e.target.files);
          e.target.value = "";
        }}
      />
      {selectedFiles.length > 0 && (
        <>
          <ToolButton
            label={t("fileManager.delete")}
            onClick={() => handleDeleteFiles(selectedFiles)}
            disabled={editLocked}
          >
            <TrashIcon />
          </ToolButton>
          {handleCopyFiles && (
            <ToolButton
              label={t("fileManager.copy")}
              onClick={() => handleCopyFiles(selectedFiles)}
            >
              <CopyIcon />
            </ToolButton>
          )}
        </>
      )}
    </>
  );
}

function RadioItems({
  value,
  onChange,
  options,
}: {
  value: string;
  onChange: (value: string) => void;
  options: [value: string, label: string][];
}) {
  return (
    <DropdownMenuRadioGroup value={value} onValueChange={onChange}>
      {options.map(([option, label]) => (
        <DropdownMenuRadioItem key={option} value={option}>
          {label}
        </DropdownMenuRadioItem>
      ))}
    </DropdownMenuRadioGroup>
  );
}

/** The menu for how the folder looks, and the less used switches. */
export function ViewMenu({
  t,
  editLocked,
  onToggleEditLock,
  onOpenUnfinished,
  showLocalPaneToggle,
  localPaneOpen,
  onToggleLocalPane,
  viewMode,
  setViewMode,
  density,
  setDensity,
  sortBy,
  setSortBy,
  sortOrder,
  setSortOrder,
}: Pick<
  FileManagerToolbarProps,
  | "t"
  | "editLocked"
  | "onToggleEditLock"
  | "onOpenUnfinished"
  | "showLocalPaneToggle"
  | "localPaneOpen"
  | "onToggleLocalPane"
  | "viewMode"
  | "setViewMode"
  | "density"
  | "setDensity"
  | "sortBy"
  | "setSortBy"
  | "sortOrder"
  | "setSortOrder"
>) {
  const entry = (label: string, onSelect?: () => void) => (
    <DropdownMenuItem onSelect={onSelect}>{t(label)}</DropdownMenuItem>
  );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={t("common.moreActions")}
        >
          <KebabHorizontalIcon />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {onToggleEditLock &&
          entry(
            editLocked
              ? "fileManager.unlockChanges"
              : "fileManager.lockChanges",
            onToggleEditLock,
          )}
        {onOpenUnfinished &&
          entry("fileManager.uploads.title", onOpenUnfinished)}
        {showLocalPaneToggle &&
          entry(
            localPaneOpen
              ? "fileManager.hideLocalFiles"
              : "fileManager.showLocalFiles",
            onToggleLocalPane,
          )}
        <RadioItems
          value={viewMode}
          onChange={(v) => setViewMode(v as typeof viewMode)}
          options={[
            ["list", t("panel.listView")],
            ["grid", t("panel.gridView")],
          ]}
        />
        {entry(
          density === "compact" ? "panel.comfortableRows" : "panel.compactRows",
          () => setDensity(density === "compact" ? "comfortable" : "compact"),
        )}
        <DropdownMenuSeparator />
        <RadioItems
          value={sortBy}
          onChange={(v) => setSortBy(v as typeof sortBy)}
          options={[
            ["name", t("fileManager.sortByName")],
            ["modified", t("fileManager.sortByDate")],
            ["size", t("fileManager.sortBySize")],
          ]}
        />
        <DropdownMenuSeparator />
        <RadioItems
          value={sortOrder}
          onChange={(v) => setSortOrder(v as typeof sortOrder)}
          options={[
            ["asc", t("fileManager.ascending")],
            ["desc", t("fileManager.descending")],
          ]}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
