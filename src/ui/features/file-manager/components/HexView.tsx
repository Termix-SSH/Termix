import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { ErrorLine } from "@/components/form-row";
import { Input } from "@/components/input";
import { kit } from "@/components/kit-looks";
import { LoadingState } from "@/components/loading-state";
import { ActionRow, Pane } from "@/components/pane";
import { ToolbarSelect } from "@/components/panel-layout";
import { runTask } from "../api/tasks-api";
import { toast } from "sonner";
import { setSudoPassword } from "../api/ssh-file-operations-api";
import { SudoPasswordDialog } from "../SudoPasswordDialog";
import {
  asciiChar,
  hexByte,
  MAX_SCROLL_HEIGHT,
  offsetText,
  parseHexBytes,
  parseOffset,
  rowAtScroll,
  toBase64,
} from "../lib/hex";
import { BLOCK_SIZE, useHexBlocks } from "../lib/use-hex-blocks";

const ROW_HEIGHT = 20;
/** Below this width a row holds 8 bytes, so it fits a phone. */
const WIDE_PX = 640;

interface Found {
  offset: number;
  length: number;
}

/** The bytes of a file, read a part at a time. Read only. */
export default function HexView({
  sessionId,
  path,
  canFind = true,
}: {
  sessionId: string;
  path: string;
  canFind?: boolean;
}) {
  const { t } = useTranslation();
  const { size, failure, version, load, reload, byteAt } = useHexBlocks(
    sessionId,
    path,
  );
  const box = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  const [perRow, setPerRow] = useState(16);
  const [topRow, setTopRow] = useState(0);
  const top = useRef(0);
  /** A scroll position set from code, whose event says nothing new. */
  const placed = useRef<number | null>(null);
  const [mark, setMark] = useState<Found | null>(null);
  const [goTo, setGoTo] = useState("");
  const [sudoDeclined, setSudoDeclined] = useState(false);
  const [mode, setMode] = useState<"text" | "hex">("text");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [searching, setSearching] = useState<AbortController | null>(null);
  const last = useRef<{ key: string; offset: number } | null>(null);

  const shownRows = Math.max(1, Math.floor(height / ROW_HEIGHT));
  const rows = Math.ceil((size ?? 0) / perRow);
  const maxTop = Math.max(0, rows - shownRows);
  const spacer = Math.min(rows * ROW_HEIGHT, MAX_SCROLL_HEIGHT);
  const squeezed = rows * ROW_HEIGHT > MAX_SCROLL_HEIGHT;

  const showRow = useCallback(
    (row: number) => {
      const next = Math.max(0, Math.min(maxTop, Math.round(row)));
      top.current = next;
      setTopRow(next);
      const element = box.current;
      if (!element) return;
      const maxScroll = element.scrollHeight - element.clientHeight;
      const wanted = squeezed
        ? maxTop
          ? (next / maxTop) * maxScroll
          : 0
        : next * ROW_HEIGHT;
      if (Math.abs(element.scrollTop - wanted) < 1) return;
      element.scrollTop = wanted;
      placed.current = element.scrollTop;
    },
    [maxTop, squeezed],
  );

  // A narrower view holds fewer bytes a row: stay at the same offset.
  const laidOut = useRef(perRow);
  useLayoutEffect(() => {
    const before = laidOut.current;
    if (before === perRow) return;
    laidOut.current = perRow;
    showRow(Math.floor((top.current * before) / perRow));
  }, [perRow, showRow]);

  const ready = size !== null;
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const measure = () => {
      setHeight(element.clientHeight);
      setPerRow(element.clientWidth >= WIDE_PX ? 16 : 8);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ready]);

  useEffect(() => {
    if (size === null) return;
    const first = Math.floor((topRow * perRow) / BLOCK_SIZE);
    const end = Math.min(size, (topRow + shownRows + 1) * perRow);
    const lastBlock = Math.floor(Math.max(0, end - 1) / BLOCK_SIZE);
    for (let index = first; index <= lastBlock; index += 1) void load(index);
    if ((lastBlock + 1) * BLOCK_SIZE < size) void load(lastBlock + 1);
  }, [topRow, perRow, shownRows, size, version, load]);

  // A very large file is squeezed into the scroll area, where a small native
  // scroll would skip thousands of rows. Wheel and touch move by rows instead.
  useEffect(() => {
    const element = box.current;
    if (!element || !squeezed) return;
    let touched = 0;
    let rest = 0;
    const move = (pixels: number) => {
      rest += pixels / ROW_HEIGHT;
      const whole = Math.trunc(rest);
      rest -= whole;
      if (whole) showRow(top.current + whole);
    };
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      move(event.deltaMode === 1 ? event.deltaY * ROW_HEIGHT : event.deltaY);
    };
    const start = (event: TouchEvent) => {
      touched = event.touches[0].clientY;
    };
    const drag = (event: TouchEvent) => {
      event.preventDefault();
      const y = event.touches[0].clientY;
      move(touched - y);
      touched = y;
    };
    element.addEventListener("wheel", wheel, { passive: false });
    element.addEventListener("touchstart", start, { passive: true });
    element.addEventListener("touchmove", drag, { passive: false });
    return () => {
      element.removeEventListener("wheel", wheel);
      element.removeEventListener("touchstart", start);
      element.removeEventListener("touchmove", drag);
    };
  }, [squeezed, showRow]);

  useEffect(() => () => searching?.abort(), [searching]);

  const onScroll = () => {
    const element = box.current!;
    if (placed.current === element.scrollTop) {
      placed.current = null;
      return;
    }
    const row = squeezed
      ? rowAtScroll(
          element.scrollTop,
          element.scrollHeight - element.clientHeight,
          maxTop,
        )
      : Math.floor(element.scrollTop / ROW_HEIGHT);
    top.current = row;
    setTopRow(row);
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    const steps: Record<string, number> = {
      ArrowUp: -1,
      ArrowDown: 1,
      PageUp: -(shownRows - 1),
      PageDown: shownRows - 1,
      Home: -rows,
      End: rows,
    };
    if (!(event.key in steps)) return;
    event.preventDefault();
    showRow(top.current + steps[event.key]);
  };

  const reveal = (found: Found) => {
    setMark(found);
    showRow(Math.floor(found.offset / perRow) - Math.floor(shownRows / 3));
  };

  const jump = (event: React.FormEvent) => {
    event.preventDefault();
    const offset = parseOffset(goTo);
    if (offset === null || size === null || offset >= size) {
      setStatus(t("fileManager.hex.badOffset"));
      return;
    }
    setStatus("");
    reveal({ offset, length: 1 });
  };

  const find = async (event: React.FormEvent) => {
    event.preventDefault();
    if (searching || size === null) return;
    const needle =
      mode === "hex" ? parseHexBytes(query) : new TextEncoder().encode(query);
    if (!needle?.length || needle.length > 256) {
      setStatus(t("fileManager.hex.badSearch"));
      return;
    }
    const key = `${mode}:${query}`;
    // The same words again look past the last match.
    const from =
      last.current?.key === key
        ? last.current.offset + 1
        : top.current * perRow;
    const abort = new AbortController();
    setSearching(abort);
    setStatus(t("fileManager.hex.searching", { percent: 0 }));
    let offset: number | null = null;
    let failed = false;
    try {
      await runTask(
        sessionId,
        "/findBytes",
        { path, from, bytes: toBase64(needle) },
        (page) => {
          for (const found of page.events) {
            if (found.kind === "match") offset = found.offset!;
            else if (found.kind === "progress") {
              setStatus(
                t("fileManager.hex.searching", {
                  percent: Math.floor((found.at! / size) * 100),
                }),
              );
            }
          }
          if (page.error) failed = true;
        },
        abort.signal,
      );
    } catch {
      failed = true;
    }
    setSearching(null);
    if (abort.signal.aborted) {
      setStatus("");
    } else if (offset !== null) {
      last.current = { key, offset };
      setStatus(
        t("fileManager.hex.foundAt", { offset: offsetText(offset, size) }),
      );
      reveal({ offset, length: needle.length });
    } else if (failed) {
      setStatus(t("fileManager.hex.searchFailed"));
    } else {
      // The next press starts from the beginning.
      last.current = { key, offset: -1 };
      setStatus(
        t(
          from > 0
            ? "fileManager.hex.notFoundAfter"
            : "fileManager.hex.notFound",
        ),
      );
    }
  };

  if (failure && size === null) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-4">
        <ErrorLine>
          {failure.reason ?? t("fileManager.hex.readFailed")}
        </ErrorLine>
        <Button
          onClick={() => {
            setSudoDeclined(false);
            reload();
          }}
        >
          {t("fileManager.follow.retry")}
        </Button>
        <SudoPasswordDialog
          open={failure.sudo && !sudoDeclined}
          onOpenChange={(open) => setSudoDeclined(!open)}
          onSubmit={async (password) => {
            try {
              await setSudoPassword(sessionId, password);
            } catch {
              toast.error(t("fileManager.sudoAuthFailed"));
              return;
            }
            reload();
          }}
        />
      </div>
    );
  }
  if (size === null) {
    return <LoadingState label={t("fileManager.loadingFile")} />;
  }

  const marked = (offset: number) =>
    mark && offset >= mark.offset && offset < mark.offset + mark.length
      ? `${kit.selected} text-selected-fg`
      : undefined;

  const lines = [];
  const count = Math.min(rows - topRow, shownRows + 1);
  for (let row = topRow; row < topRow + count; row += 1) {
    const start = row * perRow;
    const offsets = Array.from(
      { length: Math.min(perRow, size - start) },
      (_, i) => start + i,
    );
    lines.push(
      <div
        key={row}
        className="flex whitespace-pre"
        style={{ height: ROW_HEIGHT }}
      >
        <span className="text-fg-dim">{offsetText(start, size)}</span>
        <span className="ms-3">
          {Array.from({ length: perRow }, (_, i) => {
            const offset = offsets[i];
            const byte = offset === undefined ? undefined : byteAt(offset);
            return (
              <Fragment key={i}>
                {i === 8 && " "}
                <span
                  className={offset === undefined ? undefined : marked(offset)}
                >
                  {offset === undefined
                    ? "  "
                    : byte === undefined
                      ? ".."
                      : hexByte(byte)}
                </span>{" "}
              </Fragment>
            );
          })}
        </span>
        <span className="ms-2">
          {offsets.map((offset) => {
            const byte = byteAt(offset);
            return (
              <span key={offset} className={marked(offset)}>
                {byte === undefined ? " " : asciiChar(byte)}
              </span>
            );
          })}
        </span>
      </div>,
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Wraps, so the message stays on screen on a phone. */}
      <ActionRow className="h-auto min-h-action-row flex-wrap py-1">
        <form className="flex shrink-0 items-center gap-2" onSubmit={jump}>
          <Input
            aria-label={t("fileManager.hex.offset")}
            placeholder={t("fileManager.hex.offset")}
            className="w-short-field font-mono"
            value={goTo}
            onChange={(event) => setGoTo(event.target.value)}
          />
          <Button type="submit">{t("fileManager.hex.go")}</Button>
        </form>
        {canFind && (
          <form className="flex shrink-0 items-center gap-2" onSubmit={find}>
            <ToolbarSelect<"text" | "hex">
              label={t("fileManager.hex.findAs")}
              value={mode}
              onChange={setMode}
              options={[
                { value: "text", label: t("fileManager.hex.asText") },
                { value: "hex", label: t("fileManager.hex.asHex") },
              ]}
            />
            <Input
              aria-label={t("fileManager.hex.find")}
              placeholder={mode === "hex" ? "de ad be ef" : ""}
              className="w-short-field font-mono"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            {searching ? (
              <Button type="button" onClick={() => searching.abort()}>
                {t("fileManager.hex.stop")}
              </Button>
            ) : (
              <Button type="submit" disabled={!query}>
                {t("fileManager.hex.find")}
              </Button>
            )}
          </form>
        )}
        <span role="status" className="shrink-0 text-small text-fg-dim">
          {status}
        </span>
      </ActionRow>
      <Pane edge="top" className="min-h-0 flex-1">
        <div
          ref={box}
          dir="ltr"
          tabIndex={0}
          role="region"
          aria-label={t("fileManager.hex.bytes")}
          className="h-full overflow-auto thin-scrollbar px-3 font-mono text-small"
          onScroll={onScroll}
          onKeyDown={onKeyDown}
        >
          {size === 0 ? (
            <p className="py-2 text-fg-dim">{t("fileManager.fileIsEmpty")}</p>
          ) : (
            <div style={{ height: spacer }}>
              <div className="sticky top-0 w-max">{lines}</div>
            </div>
          )}
        </div>
      </Pane>
    </div>
  );
}
