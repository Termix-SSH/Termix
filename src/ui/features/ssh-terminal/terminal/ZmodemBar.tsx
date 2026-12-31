import { formatBytes } from "@/lib/format";
import { useRef } from "react";
import { DownloadIcon, UploadIcon, XIcon } from "@/components/icons";
import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import type { ZmodemState } from "./zmodem-transfer";

import { kit } from "@/components/kit-looks";
const sizeText = (bytes: number) =>
  formatBytes(bytes, { iec: true, digits: 1 });

/** The rz/sz strip over the bottom of the terminal. */
export function ZmodemBar({
  state,
  onFiles,
  onCancel,
}: {
  state: ZmodemState;
  onFiles: (files: File[]) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  if (state.phase === "idle") return null;

  const percent =
    state.phase !== "choose" && state.total > 0
      ? Math.min(100, Math.round((state.done / state.total) * 100))
      : null;

  return (
    <div
      className={`absolute inset-x-0 bottom-0 z-[120] flex items-center gap-2 px-3 py-2 text-small ${kit.hoverFill} ${kit.lineTop}`}
    >
      {state.phase === "receiving" ? (
        <DownloadIcon className="size-icon shrink-0 text-accent" />
      ) : (
        <UploadIcon className="size-icon shrink-0 text-accent" />
      )}
      {state.phase === "choose" ? (
        <>
          <span className="flex-1 truncate">{t("zmodem.waiting")}</span>
          <input
            ref={input}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = "";
              onFiles(files);
            }}
          />
          <Button size="sm" onClick={() => input.current?.click()}>
            {t("zmodem.choose")}
          </Button>
        </>
      ) : (
        <>
          <span className="min-w-0 flex-1 truncate">
            {t(
              state.phase === "sending" ? "zmodem.sending" : "zmodem.receiving",
              { name: state.name },
            )}
          </span>
          <span className="font-mono text-fg-dim">
            {sizeText(state.done)}
            {state.total > 0 ? ` / ${sizeText(state.total)}` : ""}
            {percent !== null ? ` | ${percent}%` : ""}
          </span>
        </>
      )}
      <Button
        size="icon"
        variant="ghost"
        className="size-control"
        aria-label={t("zmodem.cancel")}
        title={t("zmodem.cancel")}
        onClick={onCancel}
      >
        <XIcon className="size-icon" />
      </Button>
    </div>
  );
}
