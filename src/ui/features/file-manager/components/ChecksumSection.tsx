import { useEffect, useRef, useState } from "react";
import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { Input } from "@/components/input";
import { ToolbarSelect } from "@/components/panel-layout";
import { CopyIcon } from "@/components/icons";
import { copyToClipboard } from "@/lib/clipboard";
import { getChecksum, refusalOf, type Algorithm } from "../api/tools-api";

const LENGTHS: Record<number, Algorithm> = {
  32: "md5",
  40: "sha1",
  64: "sha256",
};

/** `ABC...  name` and `SHA256 (name) = abc...` both give the digest. */
export function digestIn(text: string): string {
  const found = text.match(/\b([0-9a-f]{64}|[0-9a-f]{40}|[0-9a-f]{32})\b/i);
  return found ? found[1].toLowerCase() : text.trim().toLowerCase();
}

export function ChecksumSection({
  sessionId,
  path,
}: {
  sessionId: string;
  path: string;
}) {
  const { t } = useTranslation();
  const [algorithm, setAlgorithm] = useState<Algorithm>("sha256");
  const [pasted, setPasted] = useState("");
  const [result, setResult] = useState<{
    algorithm: Algorithm;
    checksum: string;
  } | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const controller = useRef<AbortController | null>(null);

  useEffect(() => () => controller.current?.abort(), []);

  const run = async () => {
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    setRunning(true);
    setError(null);
    setResult(null);
    try {
      const found = await getChecksum(sessionId, path, algorithm, abort.signal);
      if (!abort.signal.aborted) setResult(found);
    } catch (problem) {
      if (abort.signal.aborted || refusalOf(problem).code === "cancelled") {
        return;
      }
      const status = (problem as { response?: { status?: number } }).response
        ?.status;
      setError(
        t(
          status === 403
            ? "fileManager.checksum.denied"
            : "fileManager.checksum.failed",
        ),
      );
    } finally {
      if (controller.current === abort) setRunning(false);
    }
  };

  const paste = (text: string) => {
    setPasted(text);
    // The length says which kind of checksum was pasted.
    const digest = digestIn(text);
    const kind = /^[0-9a-f]+$/.test(digest) && LENGTHS[digest.length];
    if (kind) setAlgorithm(kind);
  };

  const wanted = digestIn(pasted);
  const compared =
    result && wanted && LENGTHS[wanted.length] !== undefined
      ? result.algorithm === LENGTHS[wanted.length]
        ? wanted === result.checksum
        : null
      : null;

  return (
    <div className="flex flex-col gap-2">
      <span className="font-strong text-fg-dim">
        {t("fileManager.checksum.title")}
      </span>
      <div className="flex items-center gap-2">
        <ToolbarSelect<Algorithm>
          value={algorithm}
          onChange={setAlgorithm}
          label={t("fileManager.checksum.algorithm")}
          contentClassName="z-[100000]"
          options={[
            { value: "sha256", label: "SHA-256" },
            { value: "sha1", label: "SHA-1" },
            { value: "md5", label: "MD5" },
          ]}
        />
        <Button size="sm" disabled={running} onClick={() => void run()}>
          {running
            ? t("fileManager.checksum.running")
            : t("fileManager.checksum.run")}
        </Button>
      </div>
      {result && (
        <div className="flex items-start gap-2">
          <code
            translate="no"
            className="min-w-0 flex-1 break-all font-mono select-text"
          >
            {result.checksum}
          </code>
          <Button
            size="icon"
            variant="ghost"
            aria-label={t("fileManager.checksum.copy")}
            title={t("fileManager.checksum.copy")}
            onClick={() => void copyToClipboard(result.checksum)}
          >
            <CopyIcon />
          </Button>
        </div>
      )}
      {error && (
        <p className="text-error" role="alert">
          {error}
        </p>
      )}
      <Input
        value={pasted}
        className="font-mono"
        aria-label={t("fileManager.checksum.paste")}
        placeholder={t("fileManager.checksum.paste")}
        onChange={(event) => paste(event.target.value)}
      />
      {compared !== null && (
        <p className={compared ? "text-ok" : "text-error"} role="status">
          {compared
            ? t("fileManager.checksum.match")
            : t("fileManager.checksum.mismatch")}
        </p>
      )}
    </div>
  );
}
