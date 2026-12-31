import {
  NoteIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  ShareAndroidIcon,
  StackIcon,
  TrashIcon,
} from "@/components/icons";
import type { RowAction } from "@/components/row-actions";
import type { Overlay } from "./screen-overlay";
import type { Snippet, SnippetFolder } from "./types";

type Translate = (key: string) => string;

interface Can {
  create: boolean;
  edit: boolean;
  delete: boolean;
  share: boolean;
}

/** What one snippet's row offers. */
export function snippetRowActions(
  snippet: Snippet,
  {
    t,
    can,
    hasTerminals,
    onRun,
    onRunInAll,
    onOverlay,
    onDelete,
  }: {
    t: Translate;
    can: Can;
    hasTerminals: boolean;
    onRun: () => void;
    onRunInAll: () => void;
    onOverlay: (overlay: Overlay) => void;
    onDelete: () => void;
  },
): RowAction[] {
  const owned = !snippet.isShared;
  const list: RowAction[] = [
    {
      id: "run",
      label: t(snippet.isNote ? "pasteToTerminal" : "run"),
      icon: snippet.isNote ? <NoteIcon /> : <PlayIcon />,
      onSelect: onRun,
    },
  ];
  if (!snippet.isNote) {
    list.push({
      id: "run-all",
      label: t("runInAll"),
      icon: <StackIcon />,
      disabled: !hasTerminals,
      onSelect: onRunInAll,
    });
  }
  if (can.edit && owned) {
    list.push({
      id: "edit",
      label: t("editSnippetTitle"),
      icon: <PencilIcon />,
      onSelect: () => onOverlay({ kind: "edit", snippet }),
    });
  }
  if (can.share && owned) {
    list.push({
      id: "share",
      label: t("shareSnippet"),
      icon: <ShareAndroidIcon />,
      onSelect: () =>
        onOverlay({ kind: "share", target: { kind: "snippet", snippet } }),
    });
  }
  if (can.delete && owned) {
    list.push({
      id: "delete",
      label: t("deleteSnippet"),
      icon: <TrashIcon />,
      danger: true,
      separator: true,
      onSelect: onDelete,
    });
  }
  return list;
}

/** What one folder's row offers. */
export function folderRowActions(
  name: string,
  {
    t,
    can,
    folders,
    onOverlay,
    onDelete,
  }: {
    t: Translate;
    can: Can;
    folders: SnippetFolder[];
    onOverlay: (overlay: Overlay) => void;
    onDelete: () => void;
  },
): RowAction[] {
  const list: RowAction[] = [];
  if (can.create) {
    list.push({
      id: "add",
      label: t("addSnippetHere"),
      icon: <PlusIcon />,
      onSelect: () => onOverlay({ kind: "edit", snippet: null, folder: name }),
    });
  }
  if (can.edit) {
    list.push({
      id: "edit",
      label: t("editFolderTitle"),
      icon: <PencilIcon />,
      onSelect: () =>
        onOverlay({
          kind: "folder",
          folder: folders.find((folder) => folder.name === name) ?? null,
          editName: name,
        }),
    });
  }
  if (can.share) {
    list.push({
      id: "share",
      label: t("shareFolder"),
      icon: <ShareAndroidIcon />,
      onSelect: () =>
        onOverlay({ kind: "share", target: { kind: "folder", name } }),
    });
  }
  if (can.delete) {
    list.push({
      id: "delete",
      label: t("deleteFolder"),
      icon: <TrashIcon />,
      danger: true,
      separator: true,
      onSelect: onDelete,
    });
  }
  return list;
}

/** The menu at the top of the page. */
export function pageMenuActions({
  t,
  canCreate,
  canExport,
  onNewFolder,
  onExpandAll,
  onCollapseAll,
  onImport,
  onExport,
  onSettings,
  onDocs,
}: {
  t: Translate;
  canCreate: boolean;
  canExport: boolean;
  onNewFolder: () => void;
  onExpandAll: () => void;
  onCollapseAll: () => void;
  onImport: (overwrite: boolean) => void;
  onExport: () => void;
  onSettings: () => void;
  onDocs: () => void;
}): RowAction[] {
  const create: RowAction[] = canCreate
    ? [{ id: "folder", label: t("newFolder"), onSelect: onNewFolder }]
    : [];
  const imports: RowAction[] = canCreate
    ? [
        {
          id: "import",
          label: t("importSkipExisting"),
          separator: true,
          onSelect: () => onImport(false),
        },
        {
          id: "import-over",
          label: t("importOverwrite"),
          onSelect: () => onImport(true),
        },
      ]
    : [];
  return [
    ...create,
    { id: "expand", label: t("expandAll"), onSelect: onExpandAll },
    { id: "collapse", label: t("collapseAll"), onSelect: onCollapseAll },
    ...imports,
    {
      id: "export",
      label: t("exportSnippets"),
      disabled: !canExport,
      separator: !canCreate,
      onSelect: onExport,
    },
    {
      id: "settings",
      label: t("settingsTitle"),
      separator: true,
      onSelect: onSettings,
    },
    { id: "docs", label: t("docsLink"), onSelect: onDocs },
  ];
}
