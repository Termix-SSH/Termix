import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import {
  CheckIcon,
  DownloadIcon,
  GearIcon,
  LinkExternalIcon,
  SearchIcon,
  TypographyIcon,
  UndoIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from "@/components/icons";
import { ActionRow } from "@/components/pane";
import { formatPreviewSize } from "../file-manager-utils";
import type { FileViewerProps } from "./file-viewer-types";

export const MIN_FONT_SIZE = 8;
export const MAX_FONT_SIZE = 32;

/** Search, text size and the shortcut list, for text being edited. */
function EditorTools({
  fontSize,
  onFontSize,
  onSearch,
  onShortcuts,
}: {
  fontSize: number;
  onFontSize: (step: number) => void;
  onSearch: () => void;
  onShortcuts: () => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        onClick={onSearch}
        className="flex items-center gap-2"
        title={t("fileManager.searchInFile")}
        aria-label={t("fileManager.searchInFile")}
      >
        <SearchIcon className="w-4 h-4" />
      </Button>
      <div className="flex items-center gap-1">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => onFontSize(-1)}
          disabled={fontSize <= MIN_FONT_SIZE}
          title={t("fileManager.decreaseFontSize")}
          aria-label={t("fileManager.decreaseFontSize")}
          className="w-control h-control p-0"
        >
          <ZoomOutIcon className="w-4 h-4" />
        </Button>
        <span className="text-small text-fg-dim w-control text-center select-none">
          {fontSize}px
        </span>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => onFontSize(1)}
          disabled={fontSize >= MAX_FONT_SIZE}
          title={t("fileManager.increaseFontSize")}
          aria-label={t("fileManager.increaseFontSize")}
          className="w-control h-control p-0"
        >
          <ZoomInIcon className="w-4 h-4" />
        </Button>
      </div>
      <Button
        variant="ghost"
        size="sm"
        onClick={onShortcuts}
        className="flex items-center gap-2"
        title={t("fileManager.showKeyboardShortcuts")}
        aria-label={t("fileManager.showKeyboardShortcuts")}
      >
        <TypographyIcon className="w-4 h-4" />
      </Button>
    </>
  );
}

function ExternalEditor({
  onOpen,
  onChoose,
}: {
  onOpen: () => void;
  onChoose?: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center gap-1">
      <Button
        variant="outline"
        size="sm"
        onClick={onOpen}
        className="flex items-center gap-2"
      >
        <LinkExternalIcon className="w-4 h-4" />
        {t("fileManager.openExternalEditor")}
      </Button>
      {onChoose && (
        <Button
          variant="ghost"
          size="sm"
          onClick={onChoose}
          className="h-control w-control p-0"
          title={t("fileManager.chooseExternalEditor")}
          aria-label={t("fileManager.chooseExternalEditor")}
        >
          <GearIcon className="w-4 h-4" />
        </Button>
      )}
    </div>
  );
}

export function FileViewerToolbar({
  icon,
  file,
  hasChanges,
  isSaving,
  isEditable,
  encodingControl,
  editorTools,
  onRevert,
  onSave,
  onDownload,
  onOpenExternal,
  onChooseExternalEditor,
}: Pick<
  FileViewerProps,
  | "file"
  | "isSaving"
  | "isEditable"
  | "encodingControl"
  | "onRevert"
  | "onDownload"
  | "onOpenExternal"
  | "onChooseExternalEditor"
> & {
  icon: React.ReactNode;
  hasChanges: boolean;
  editorTools: React.ComponentProps<typeof EditorTools>;
  onSave: () => void;
}) {
  const { t } = useTranslation();
  return (
    <ActionRow>
      {icon}
      <span className="shrink-0 text-small text-fg-dim">
        {formatPreviewSize(file.size, t)}
      </span>
      {file.modified && (
        <span className="shrink-0 text-small text-fg-dim">
          {t("fileManager.modified")}: {file.modified}
        </span>
      )}
      {hasChanges && (
        <span className="shrink-0 text-small text-warn">
          {t("common.unsavedChanges")}
        </span>
      )}
      {encodingControl}
      {isEditable && <EditorTools {...editorTools} />}
      {hasChanges && (
        <>
          <Button
            variant="outline"
            size="sm"
            onClick={onRevert}
            disabled={isSaving}
            className="flex items-center gap-2"
          >
            <UndoIcon className="w-4 h-4" />
            {t("fileManager.revert")}
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={onSave}
            disabled={isSaving}
            className="flex items-center gap-2"
          >
            <CheckIcon className="w-4 h-4" />
            {t("common.save")}
          </Button>
        </>
      )}
      {onDownload && (
        <Button
          variant="outline"
          size="sm"
          onClick={onDownload}
          className="flex items-center gap-2"
        >
          <DownloadIcon className="w-4 h-4" />
          {t("fileManager.download")}
        </Button>
      )}
      {isEditable && onOpenExternal && (
        <ExternalEditor
          onOpen={onOpenExternal}
          onChoose={onChooseExternalEditor}
        />
      )}
    </ActionRow>
  );
}
