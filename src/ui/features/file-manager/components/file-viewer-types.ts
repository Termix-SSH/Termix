interface FileItem {
  name: string;
  type: "file" | "directory" | "link";
  path: string;
  size?: number;
  modified?: string;
  permissions?: string;
  owner?: string;
  group?: string;
}

export interface FileViewerProps {
  file: FileItem;
  content?: string;
  savedContent?: string;
  isLoading?: boolean;
  isSaving?: boolean;
  isEditable?: boolean;
  resetKey?: number;
  /** Shown instead of the file when it could not be read. */
  loadError?: string;
  /** Shows the file as text, at this line. lineNonce asks for it again. */
  line?: number;
  lineNonce?: number;
  encodingControl?: React.ReactNode;
  onContentChange?: (content: string) => void;
  onSave?: (content: string) => void;
  onRevert?: () => void;
  onDownload?: () => void;
  onOpenExternal?: () => void;
  onChooseExternalEditor?: () => void;
  onMediaDimensionsChange?: (dimensions: {
    width: number;
    height: number;
  }) => void;
}
