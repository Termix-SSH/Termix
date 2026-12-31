import type { ToolEntry } from "@/features/ssh-terminal/terminal/terminal-types";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  BellIcon,
  BroadcastIcon,
  CopyIcon,
  DownloadIcon,
  KeyIcon,
  PencilIcon,
  SearchIcon,
  TerminalIcon,
  TrashIcon,
  TypographyIcon,
  UndoIcon,
} from "@/components/icons";
import { toast } from "sonner";
import { copyToClipboard } from "@/lib/clipboard";
import type { TerminalHandle } from "../terminal/terminal-types";
import { fillPasswords, getBroadcastState } from "./broadcast/broadcast-store";
import { toggleBroadcast } from "./broadcast/ask-broadcast";
import { shell } from "@/registry/shell-bridge";
import { linesToText } from "./buffer-lines";
import { downloadText, outputFileName } from "./save-output";

type Translate = (key: string, options?: Record<string, unknown>) => string;

interface ToolContext {
  /** Tab id. Embedded terminals have none, so they can't join a broadcast. */
  sessionId?: string;
  hostName: string;
  handle: () => TerminalHandle | null | undefined;
}

export const SEND_KEYS: ReadonlyArray<{ key: string; data: string }> = [
  { key: "Ctrl+C", data: "\x03" },
  { key: "Ctrl+Z", data: "\x1a" },
  { key: "Ctrl+\\", data: "\x1c" },
  { key: "Ctrl+D", data: "\x04" },
  { key: "Esc", data: "\x1b" },
];

/** Fills saved passwords where a terminal is asking and says how it went. */
export async function fillPasswordsWithToast(
  t: Translate,
  ids: readonly string[],
): Promise<void> {
  const { filled, notAsking, noPassword } = await fillPasswords(ids);
  if (filled > 0) {
    toast.success(t("terminalTools.fill.done", { count: filled }));
  }
  if (noPassword > 0) {
    toast.error(t("terminalTools.fill.noPassword", { count: noPassword }));
  }
  if (notAsking > 0) {
    toast.info(t("terminalTools.fill.notAsking", { count: notAsking }));
  }
}

/** Left out on a serial line, which has no login or shell of its own. */
const NEEDS_SHELL = new Set(["fillPassword", "resetShell"]);

function currentText(handle: TerminalHandle): string {
  return linesToText(handle.readBufferLines());
}

/** Every tool, for the toolbar, right click menu, palette and phone key row. */
export function buildToolEntries(t: Translate, ctx: ToolContext): ToolEntry[] {
  const { sessionId } = ctx;
  const withHandle = (run: (handle: TerminalHandle) => void) => () => {
    const handle = ctx.handle();
    if (handle) run(handle);
  };
  // The menu hands focus back to its button once it closes, so wait for that.
  const thenFocus = (run: (handle: TerminalHandle) => void) =>
    withHandle((handle) => {
      run(handle);
      setTimeout(() => handle.focus(), 50);
    });
  const saveAs = (text: string) => {
    if (!text) {
      toast.info(t("terminalTools.output.empty"));
      return;
    }
    downloadText(outputFileName(ctx.hostName), text);
  };
  const copy = (text: string) => {
    if (!text) {
      toast.info(t("terminalTools.output.empty"));
      return;
    }
    void copyToClipboard(text).then((copied) => {
      if (copied) toast.success(t("terminalTools.output.copied"));
      else toast.error(t("terminalTools.output.copyFailed"));
    });
  };

  const jump = (direction: -1 | 1) =>
    thenFocus((handle) => {
      if (!handle.jumpToCommand?.(direction)) {
        toast.info(t("terminalTools.commands.none"));
      }
    });
  // The palette has no terminal yet when it lists these.
  const commands: ToolEntry[] =
    ctx.handle() && !ctx.handle()?.hasCommands?.()
      ? []
      : [
          {
            key: "previousCommand",
            group: "find",
            icon: ArrowUpIcon,
            label: t("terminalTools.commands.previous"),
            run: jump(-1),
          },
          {
            key: "nextCommand",
            group: "find",
            icon: ArrowDownIcon,
            label: t("terminalTools.commands.next"),
            run: jump(1),
          },
          {
            key: "copyLastOutput",
            group: "output",
            icon: CopyIcon,
            label: t("terminalTools.commands.copyLast"),
            run: withHandle((handle) => {
              const text = handle.lastOutput?.() ?? null;
              if (text === null) toast.info(t("terminalTools.commands.none"));
              else copy(text);
            }),
          },
        ];

  const session: ToolEntry[] = sessionId
    ? [
        {
          key: "broadcast",
          group: "session",
          icon: BroadcastIcon,
          label: getBroadcastState().members.includes(sessionId)
            ? t("terminalTools.broadcast.stop")
            : t("terminalTools.broadcast.start"),
          run: () => toggleBroadcast(shell.confirm, sessionId),
        },
        {
          key: "fillPassword",
          group: "session",
          icon: KeyIcon,
          label: t("terminalTools.fill.label"),
          run: () => {
            const { members } = getBroadcastState();
            void fillPasswordsWithToast(
              t,
              members.includes(sessionId) ? members : [sessionId],
            );
          },
        },
        {
          key: "findAll",
          group: "find",
          icon: SearchIcon,
          label: t("terminalTools.find.all"),
          run: withHandle((handle) => handle.openTool("findAll")),
        },
        {
          key: "watch",
          group: "find",
          icon: BellIcon,
          label: t("terminalTools.watch.title"),
          run: withHandle((handle) => handle.openTool("watch")),
        },
      ]
    : [];

  const entries: ToolEntry[] = [
    ...(ctx.handle()?.extraTools?.() ?? []),
    {
      key: "commandBox",
      group: "session",
      icon: PencilIcon,
      label: t("terminalTools.commandBox.title"),
      run: withHandle((handle) => handle.openTool("commandBox")),
    },
    ...session,
    ...commands,
    {
      key: "saveOutput",
      group: "output",
      icon: DownloadIcon,
      label: t("terminalTools.output.save"),
      run: withHandle((handle) => saveAs(currentText(handle))),
    },
    {
      key: "copyOutput",
      group: "output",
      icon: CopyIcon,
      label: t("terminalTools.output.copy"),
      run: withHandle((handle) => copy(currentText(handle))),
    },
    {
      key: "saveSelection",
      group: "output",
      icon: TypographyIcon,
      label: t("terminalTools.output.saveSelection"),
      run: withHandle((handle) => saveAs(handle.getSelection())),
    },
    {
      key: "resetDisplay",
      group: "fix",
      icon: UndoIcon,
      label: t("terminalTools.fix.resetDisplay"),
      run: thenFocus((handle) => handle.resetDisplay()),
    },
    {
      key: "clearScrollback",
      group: "fix",
      icon: TrashIcon,
      label: t("terminalTools.fix.clearScrollback"),
      run: thenFocus((handle) => handle.clearScrollback()),
    },
    {
      key: "resetShell",
      group: "fix",
      icon: TerminalIcon,
      label: t("terminalTools.fix.resetShell"),
      run: withHandle((handle) => handle.openTool("resetShell")),
    },
    ...SEND_KEYS.map(({ key, data }): ToolEntry => ({
      key: `send:${key}`,
      group: "keys",
      label: key,
      run: thenFocus((handle) => handle.typeInput(data)),
    })),
    {
      key: "sendCustomKey",
      group: "keys",
      label: t("terminalTools.keys.custom"),
      run: withHandle((handle) => handle.openTool("sendKey")),
    },
  ];
  return ctx.handle()?.hasShell?.() === false
    ? entries.filter(({ key }) => !NEEDS_SHELL.has(key))
    : entries;
}
