import React, { useEffect, useRef } from "react";
import type { FileManagerGridProps } from "./file-grid-parts";
import type { useGridLayout } from "./useGridLayout";
export function useGridRename(
  props: FileManagerGridProps,
  layout: ReturnType<typeof useGridLayout>,
) {
  const { onRename, editingFile, onCancelEdit } = props;
  const { setEditingName, editingName } = layout;

  const editInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (editingFile) {
      setEditingName(editingFile.name);
      setTimeout(() => {
        editInputRef.current?.focus();
        editInputRef.current?.select();
      }, 0);
    }
  }, [editingFile, setEditingName]);

  const handleEditConfirm = () => {
    if (
      editingFile &&
      onRename &&
      editingName.trim() &&
      editingName !== editingFile.name
    ) {
      onRename(editingFile, editingName.trim());
    }
    onCancelEdit?.();
  };

  const handleEditCancel = () => {
    setEditingName("");
    onCancelEdit?.();
  };

  const handleEditKeyDown = (e: React.KeyboardEvent) => {
    // Enter and Escape also drive the input method while it composes a word.
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Enter") {
      e.preventDefault();
      // Stop the global grid Enter-to-open shortcut firing after the input unmounts.
      e.stopPropagation();
      handleEditConfirm();
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      handleEditCancel();
    }
  };
  return { editInputRef, handleEditKeyDown, handleEditConfirm };
}
