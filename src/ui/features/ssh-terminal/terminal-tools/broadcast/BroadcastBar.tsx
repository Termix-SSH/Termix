import { useState } from "react";
import {
  BroadcastIcon,
  KeyIcon,
  PauseIcon,
  PencilIcon,
  PeopleIcon,
  PlayIcon,
  TypographyIcon,
  XIcon,
} from "@/components/icons";
import { toast } from "sonner";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/popover";
import { useTranslation } from "@/app-api";
import { fillPasswordsWithToast, SEND_KEYS } from "../tool-entries";
import {
  sendToBroadcastGroup,
  setBroadcastPaused,
  stopBroadcast,
  useBroadcast,
  useBroadcastSessions,
} from "./broadcast-store";
import { BroadcastTargets } from "./BroadcastTargets";

import { kit } from "@/components/kit-looks";
const BAR_BUTTON = `inline-flex h-6 shrink-0 items-center gap-1 px-1 text-small text-fg-dim hover:text-fg focus-visible:outline-none data-[state=open]:text-fg ${kit.hover} ${kit.focusRing} ${kit.openHover}`;

/** The row above every terminal in the group while a broadcast runs. */
export function BroadcastBar({
  tabId,
  composing,
  onCompose,
  onCustomKey,
}: {
  tabId: string;
  /** The command box is open under this terminal. */
  composing: boolean;
  onCompose: () => void;
  onCustomKey: () => void;
}) {
  const { t } = useTranslation();
  const { members, paused, atPrompt } = useBroadcast();
  const sessions = useBroadcastSessions();
  // A group of one has nobody to reach, so ask who else right away.
  const [targetsOpen, setTargetsOpen] = useState(members.length < 2);

  const offline = sessions.filter(
    (session) => members.includes(session.id) && session.connected === false,
  ).length;
  const status = paused
    ? t("terminalTools.broadcast.paused")
    : atPrompt.includes(tabId)
      ? t("terminalTools.broadcast.pausedForPassword")
      : t("terminalTools.broadcast.on");

  async function sendKey(data: string) {
    const { skipped } = await sendToBroadcastGroup(data, { raw: true });
    if (skipped > 0) {
      toast.warning(t("terminalTools.broadcast.skipped", { count: skipped }));
    }
  }

  return (
    <div
      data-broadcast-bar
      className={`shrink-0 ${kit.lineBottom} ${kit.content}`}
    >
      <div className="flex flex-wrap items-center gap-1 px-1 py-0">
        <span
          role="status"
          className="inline-flex items-center gap-1 px-1 text-small font-strong"
          style={{ color: "var(--tmx-warn)" }}
        >
          <BroadcastIcon className="size-icon shrink-0" />
          {status} |{" "}
          {sessions
            .filter((s) => members.includes(s.id))
            .map((s) => s.label || s.hostName || s.ip || s.id)
            .join(", ")}
        </span>
        <Popover open={targetsOpen} onOpenChange={setTargetsOpen}>
          <PopoverTrigger asChild>
            <button type="button" className={BAR_BUTTON}>
              <PeopleIcon className="size-icon" />
              {t("terminalTools.broadcast.members", { count: members.length })}
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            className="w-auto p-2"
            // The menu that started this gives the focus back to the terminal,
            // which must not close the list. A click beside it does.
            onFocusOutside={(event) => event.preventDefault()}
          >
            <BroadcastTargets tabId={tabId} members={members} />
          </PopoverContent>
        </Popover>
        {offline > 0 && (
          <span className="px-1 text-small text-fg-dim">
            {t("terminalTools.broadcast.offlineCount", { count: offline })}
          </span>
        )}
        <button
          type="button"
          className={BAR_BUTTON}
          aria-pressed={composing}
          onClick={onCompose}
        >
          <PencilIcon className="size-icon" />
          {t("terminalTools.broadcast.compose")}
        </button>
        <button
          type="button"
          className={BAR_BUTTON}
          onClick={() => void fillPasswordsWithToast(t, members)}
        >
          <KeyIcon className="size-icon" />
          {t("terminalTools.fill.label")}
        </button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" className={BAR_BUTTON}>
              <TypographyIcon className="size-icon" />
              {t("terminalTools.keys.title")}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {SEND_KEYS.map(({ key, data }) => (
              <DropdownMenuItem key={key} onSelect={() => sendKey(data)}>
                {key}
              </DropdownMenuItem>
            ))}
            <DropdownMenuItem onSelect={onCustomKey}>
              {t("terminalTools.keys.custom")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <span className="flex-1" />
        <button
          type="button"
          className={BAR_BUTTON}
          onClick={() => setBroadcastPaused(!paused)}
        >
          {paused ? (
            <PlayIcon className="size-icon" />
          ) : (
            <PauseIcon className="size-icon" />
          )}
          {paused
            ? t("terminalTools.broadcast.resume")
            : t("terminalTools.broadcast.pause")}
        </button>
        <button type="button" className={BAR_BUTTON} onClick={stopBroadcast}>
          <XIcon className="size-icon" />
          {t("terminalTools.broadcast.stopShort")}
        </button>
      </div>
    </div>
  );
}
