import JSZip from "jszip";
import { useEffect, useState } from "react";
import { useTranslation } from "@/app-api";
import { LoadingState } from "@/components/loading-state";
import { Table } from "@/components/table";

export default function ArchivePreview({ content }: { content: string }) {
  const { t } = useTranslation();
  const [names, setNames] = useState<string[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    setNames(null);
    setFailed(false);
    JSZip.loadAsync(content, { base64: true })
      .then((zip) => {
        if (active) setNames(Object.keys(zip.files));
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [content]);
  if (failed) return <p role="alert">{t("fileManager.archiveReadError")}</p>;
  if (!names) return <LoadingState />;
  if (!names.length) return <p>{t("fileManager.archiveEmpty")}</p>;
  return (
    <Table
      columns={[
        { id: "name", header: t("fileManager.name"), cell: (name) => name },
      ]}
      rows={names}
      rowKey={(name) => name}
      label={t("fileManager.archiveName")}
    />
  );
}
