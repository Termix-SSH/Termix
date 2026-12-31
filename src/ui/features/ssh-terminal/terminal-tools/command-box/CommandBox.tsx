import { useEffect, useRef, useState } from "react";
import { PaperAirplaneIcon, XIcon } from "@/components/icons";
import { toast } from "sonner";
import { Button } from "@/components/button";
import { Checkbox } from "@/components/checkbox";
import { Label } from "@/components/label";
import { Textarea } from "@/components/textarea";
import { useTranslation } from "@/app-api";
import { commandHistory as history } from "./command-history";
import type { CommandSent } from "./send-command";

import { kit } from "@/components/kit-looks";
const MAX_HISTORY = 50;

/** Write a command of one or more lines first, then send it. */
export function CommandBox({
  send,
  group,
  openCount,
  onClose,
}: {
  send: (text: string, run: boolean) => Promise<CommandSent>;
  /** It goes to a broadcast group. */
  group: boolean;
  /** Goes up each time the box is asked for, to take focus again. */
  openCount: number;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const [run, setRun] = useState(true);
  const position = useRef(-1);
  const field = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    // A menu that opened the box hands focus back first.
    const timer = setTimeout(() => field.current?.focus(), 60);
    return () => clearTimeout(timer);
  }, [openCount]);

  async function submit() {
    if (!text.trim()) return;
    const { sent, skipped, secret } = await send(text, run);
    if (skipped > 0) {
      toast.warning(t("terminalTools.broadcast.skipped", { count: skipped }));
    }
    if (sent === 0) return;
    if (!secret && history[0] !== text) history.unshift(text);
    history.length = Math.min(history.length, MAX_HISTORY);
    position.current = -1;
    setText("");
  }

  function recall(step: number) {
    const next = position.current + step;
    if (next >= history.length) return;
    position.current = Math.max(next, -1);
    setText(position.current < 0 ? "" : history[position.current]);
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    e.stopPropagation();
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      void submit();
    } else if (e.key === "ArrowUp" && e.currentTarget.selectionStart === 0) {
      e.preventDefault();
      recall(1);
    } else if (
      e.key === "ArrowDown" &&
      position.current >= 0 &&
      e.currentTarget.selectionEnd === text.length
    ) {
      e.preventDefault();
      recall(-1);
    }
  }

  return (
    <div
      data-command-box
      className={`flex shrink-0 items-start gap-2 p-1 ${kit.lineTop} ${kit.content}`}
    >
      <Textarea
        ref={field}
        dir="ltr"
        value={text}
        rows={2}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        autoComplete="off"
        placeholder={
          group
            ? t("terminalTools.broadcast.composeHint")
            : t("terminalTools.commandBox.hint")
        }
        aria-label={t("terminalTools.commandBox.title")}
        className="min-h-0 min-w-0 flex-1 resize-y font-mono text-small"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={handleKeyDown}
      />
      <div className="flex shrink-0 flex-col gap-1">
        <Button size="xs" disabled={!text.trim()} onClick={() => void submit()}>
          <PaperAirplaneIcon className="size-3" />
          {t("terminalTools.broadcast.send")}
        </Button>
        <Label className="flex items-center gap-1 text-small font-normal">
          <Checkbox
            checked={run}
            onCheckedChange={(next) => setRun(next === true)}
          />
          {t("terminalTools.broadcast.pressEnter")}
        </Label>
      </div>
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label={t("common.close")}
        title={t("common.close")}
        onClick={onClose}
      >
        <XIcon className="size-icon" />
      </Button>
    </div>
  );
}
