import { toast } from "sonner";
import { usePermission, useTranslation } from "@/app-api";
import { useConfirm } from "@/components/surface/surface-scope";
import type { RowAction } from "@/components/row-actions";
import { copyToClipboard } from "@/lib/clipboard";
import type { Recording } from "@/types/session-recording/api";
import {
  exportRecordings,
  formatsFor,
  type ExportFormat,
} from "./export/export-jobs";
import { recordingTitle } from "./format";
import { deleteRecording, holdRecording } from "./recordings-api";

/** A link that opens a recording, at a time when one is given. */
export function recordingLink(id: number, seconds = 0): string {
  const url = new URL("/", location.href);
  url.searchParams.set("view", "session-logs");
  url.searchParams.set("recording", String(id));
  if (seconds > 0) url.searchParams.set("t", String(Math.floor(seconds)));
  return url.toString();
}

/** What people can do with recordings, for the list and the player. */
export function useRecordingActions() {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const mayDelete = usePermission("admin.plugins.manage");
  const mayAudit = usePermission("audit");

  const save = async (recordings: Recording[], format: ExportFormat) => {
    let chosen = format;
    if (format === "video") {
      const { canMakeVideo } = await import("./export/video");
      if (!(await canMakeVideo())) {
        const instead = await confirm({
          title: t("export.noVideo"),
          description: t("export.noVideoHint"),
          confirmLabel: t("export.raw.other"),
        });
        if (!instead) return;
        chosen = "raw";
      }
    }
    void exportRecordings(recordings, chosen);
  };

  /** The formats every one of them can be saved as. */
  const formats = (recordings: Recording[]): ExportFormat[] => {
    const [first, ...rest] = recordings.map(formatsFor);
    return (first ?? []).filter((format) =>
      rest.every((other) => other.includes(format)),
    );
  };

  const formatLabel = (format: ExportFormat, recordings: Recording[]) =>
    format !== "raw"
      ? t(`export.${format}`)
      : recordings.every((recording) => recording.format === "asciicast")
        ? t("export.raw.terminal")
        : t("export.raw.other");

  const exportActions = (recordings: Recording[]): RowAction[] => {
    const offered = formats(recordings);
    return (offered.length > 0 ? offered : (["raw"] as const)).map(
      (format) => ({
        id: format,
        label: formatLabel(format, recordings),
        onSelect: () => void save(recordings, format),
      }),
    );
  };

  const copyLink = async (id: number, seconds?: number) => {
    if (await copyToClipboard(recordingLink(id, seconds))) {
      toast.success(t("player.linkCopied"));
    }
  };

  const setHold = async (recording: Recording, hold: boolean) => {
    try {
      await holdRecording(recording.id, hold);
      return true;
    } catch {
      toast.error(t("list.actionFailed"));
      return false;
    }
  };

  /** Asks, then deletes. Resolves with the ids that are gone. */
  const remove = async (recordings: Recording[]): Promise<number[]> => {
    const ok = await confirm({
      title:
        recordings.length === 1
          ? t("list.deleteOne", { name: recordingTitle(recordings[0]) })
          : t("list.deleteMany", { count: recordings.length }),
      confirmLabel: t("list.delete"),
      destructive: true,
    });
    if (!ok) return [];
    const gone: number[] = [];
    for (const { id } of recordings) {
      try {
        await deleteRecording(id);
        gone.push(id);
      } catch {
        // On hold, or still being made. Counted below.
      }
    }
    const kept = recordings.length - gone.length;
    if (kept > 0) toast.error(t("list.deleteKept", { count: kept }));
    return gone;
  };

  return { mayDelete, mayAudit, exportActions, copyLink, setHold, remove };
}
