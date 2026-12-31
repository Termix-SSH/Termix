import { ToolbarSelect } from "@/components/panel-layout";
import type { FilesScreenModel } from "./useFilesScreen";

/** The files open in this view, to switch between them. */
export function OpenFilesSelect({ screen }: { screen: FilesScreenModel }) {
  const { t } = screen.state;
  const { documents, active, showDocument } = screen.documents;
  return (
    <ToolbarSelect
      value={active?.path ?? ""}
      label={t("fileManager.openFiles")}
      className="min-w-short-field shrink"
      onChange={(path) =>
        void showDocument(documents.find((file) => file.path === path) ?? null)
      }
      options={[
        { value: "", label: t("fileManager.openFiles") },
        ...documents.map((file) => ({ value: file.path, label: file.path })),
      ]}
    />
  );
}
