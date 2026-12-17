import { useRef, useState } from "react";
import { PaperAirplaneIcon } from "@/components/icons";
import { toast } from "sonner";
import { Button } from "@/components/button";
import { Checkbox } from "@/components/checkbox";
import { Label } from "@/components/label";
import { Textarea } from "@/components/textarea";
import { useTranslation } from "@/app-api";
import { sendToBroadcastGroup } from "./broadcast-store";

import { kit } from "@/components/kit-looks";
const MAX_HISTORY = 50;
const history: string[] = [];

/** Write a command first, then send it to the whole group at once. */
export function BroadcastCompose() {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const [run, setRun] = useState(true);
  const position = useRef(-1);

  async function send() {
    if (!text.trim()) return;
    const { sent, skipped } = await sendToBroadcastGroup(text, { run });
    if (skipped > 0) {
      toast.warning(t("terminalTools.broadcast.skipped", { count: skipped }));
    }
    if (sent === 0) return;
    if (history[0] !== text) history.unshift(text);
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
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      void send();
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
    <div className={`flex items-start gap-2 p-1 ${kit.lineTop}`}>
      <Textarea
        value={text}
        rows={2}
        autoFocus
        spellCheck={false}
        placeholder={t("terminalTools.broadcast.composeHint")}
        aria-label={t("terminalTools.broadcast.compose")}
        className="min-h-0 flex-1 resize-y font-mono text-small"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={handleKeyDown}
      />
      <div className="flex shrink-0 flex-col gap-1">
        <Button size="xs" disabled={!text.trim()} onClick={() => void send()}>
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
    </div>
  );
}
