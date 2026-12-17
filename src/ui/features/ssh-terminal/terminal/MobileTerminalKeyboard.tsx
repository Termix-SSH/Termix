import { useEffect, useRef, useState } from "react";
import {
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  PasteIcon,
  PencilIcon,
  PlusIcon,
  ToolsIcon,
  UndoIcon,
  XIcon,
} from "@/components/icons";
import { toast } from "sonner";
import type { TerminalHandle } from "./terminal-types";
import { ToolsMenuItems } from "../terminal-tools/ToolsMenu";
import { buildToolEntries } from "../terminal-tools/tool-entries";
import { Pane } from "@/components/pane";
import { cn } from "@/lib/utils";
import { Button } from "@/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import { Input } from "@/components/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/sheet";
import { useTranslation } from "@/app-api";

import { kit } from "@/components/kit-looks";
interface MobileTerminalKeyboardProps {
  terminalRef: React.RefObject<TerminalHandle | null>;
  /** Tab id, for the tools that work across terminals. */
  sessionId?: string;
  hostName?: string;
}

const CTRL_MAP: Record<string, string> = {
  a: "\x01",
  c: "\x03",
  d: "\x04",
  k: "\x0B",
  l: "\x0C",
  r: "\x12",
  u: "\x15",
  w: "\x17",
  z: "\x1A",
};

const DEFAULT_QUICK_KEYS = [
  "/",
  "|",
  "~",
  "-",
  "_",
  "#",
  "\\",
  '"',
  "'",
  ";",
  ":",
  "!",
  "&",
];

const LS_KEY = "termix:mobileQuickKeys";

function loadQuickKeys(): string[] {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.every((v) => typeof v === "string"))
        return parsed;
    }
  } catch {
    /* ignore */
  }
  return DEFAULT_QUICK_KEYS;
}

function saveQuickKeys(keys: string[]) {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(keys));
  } catch {
    /* ignore */
  }
}

// Shared button styles
const KEY_BASE =
  "flex items-center justify-center rounded-control select-none touch-none shrink-0";
const KEY_NORMAL = `text-fg ${kit.content} ${kit.hover}`;
const KEY_ACTIVE = `text-focus ${kit.hoverFill}`;
const KEY_MD = "h-touch px-3 min-w-touch text-small font-strong";
const KEY_SM = "h-touch w-touch";

// --- QuickKeysSheet ---

interface QuickKeysSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  quickKeys: string[];
  onUpdateKeys: (keys: string[]) => void;
}

function QuickKeysSheet({
  open,
  onOpenChange,
  quickKeys,
  onUpdateKeys,
}: QuickKeysSheetProps) {
  const { t } = useTranslation();
  const [newSymbol, setNewSymbol] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) setNewSymbol("");
  }, [open]);

  function addKey() {
    const sym = newSymbol.trim();
    if (!sym || quickKeys.includes(sym) || sym.length > 8) {
      setNewSymbol("");
      return;
    }
    onUpdateKeys([...quickKeys, sym]);
    setNewSymbol("");
    inputRef.current?.focus();
  }

  function removeKey(index: number) {
    onUpdateKeys(quickKeys.filter((_, i) => i !== index));
  }

  function resetDefaults() {
    onUpdateKeys(DEFAULT_QUICK_KEYS);
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        className={`max-h-[70vh] flex flex-col ${kit.lineColor}`}
      >
        <SheetHeader className="flex-row items-start justify-between pr-6">
          <div>
            <SheetTitle>{t("mobileKeyboard.quickKeysTitle")}</SheetTitle>
            <SheetDescription>
              {t("mobileKeyboard.quickKeysDesc")}
            </SheetDescription>
          </div>
          <Button
            variant="ghost"
            size="sm"
            className="text-small"
            onClick={resetDefaults}
          >
            <UndoIcon className="size-3 mr-1" />
            {t("mobileKeyboard.resetDefaults")}
          </Button>
        </SheetHeader>

        <div className="flex-1 overflow-y-auto px-4 py-2">
          <div className="flex flex-wrap gap-2">
            {quickKeys.map((sym, i) => (
              <div
                key={i}
                className={`flex items-center gap-1 h-control pl-3 pr-1 rounded-control text-small font-strong text-fg ${kit.hoverFill} ${kit.lineBox}`}
              >
                <span className="font-mono">{sym}</span>
                <button
                  className="size-icon flex items-center justify-center rounded-control hover:text-error"
                  onClick={() => removeKey(i)}
                  title={t("mobileKeyboard.removeQuickKey")}
                >
                  <XIcon className="size-3" />
                </button>
              </div>
            ))}
          </div>
        </div>

        <div className={`flex gap-2 px-4 py-2 ${kit.lineTop}`}>
          <Input
            ref={inputRef}
            value={newSymbol}
            onChange={(e) => setNewSymbol(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") addKey();
            }}
            maxLength={8}
            placeholder={t("mobileKeyboard.quickKeyPlaceholder")}
            className="h-control text-small font-mono"
          />
          <Button
            variant="outline"
            size="lg"
            className="h-control shrink-0"
            onClick={addKey}
            disabled={!newSymbol.trim() || quickKeys.includes(newSymbol.trim())}
          >
            <PlusIcon className="size-icon mr-1" />
            {t("mobileKeyboard.addQuickKey")}
          </Button>
        </div>

        <SheetFooter className="pt-0">
          <Button
            variant="outline"
            className={`w-full text-accent hover:text-accent dark:bg-transparent ${kit.pickedColor} ${kit.hoverSelected}`}
            onClick={() => onOpenChange(false)}
          >
            {t("mobileKeyboard.done")}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

// --- CtrlPanel ---

interface CtrlPanelProps {
  onSend: (letter: string) => void;
}

function CtrlPanel({ onSend }: CtrlPanelProps) {
  const CTRL_KEYS = ["c", "d", "l", "u", "z", "a", "r", "w", "k"];

  return (
    <div
      className={`flex items-center gap-1 px-2 py-1 overflow-x-auto ${kit.hoverFill} ${kit.lineTop}`}
    >
      {CTRL_KEYS.map((k) => (
        <button
          key={k}
          className={cn(KEY_BASE, KEY_NORMAL, KEY_MD, "font-mono")}
          onPointerDown={(e) => {
            e.preventDefault();
            onSend(k);
          }}
          title={`Ctrl+${k.toUpperCase()}`}
        >
          ^{k.toUpperCase()}
        </button>
      ))}
    </div>
  );
}

// --- MobileTerminalKeyboard ---

export function MobileTerminalKeyboard({
  terminalRef,
  sessionId,
  hostName = "",
}: MobileTerminalKeyboardProps) {
  const { t } = useTranslation();
  const [altActive, setAltActive] = useState(false);
  const [ctrlActive, setCtrlActive] = useState(false);
  const [shiftActive, setShiftActive] = useState(false);
  const [quickKeys, setQuickKeys] = useState<string[]>(loadQuickKeys);
  const [sheetOpen, setSheetOpen] = useState(false);

  function send(seq: string) {
    if (altActive) {
      seq = "\x1b" + seq;
      setAltActive(false);
    }
    const terminal = terminalRef.current;
    if (terminal?.typeInput) terminal.typeInput(seq);
    else terminal?.sendInput?.(seq);
  }

  async function handlePaste() {
    try {
      const text = window.electronClipboard
        ? await window.electronClipboard.readText()
        : ((await navigator.clipboard?.readText?.()) ?? "");
      if (text) terminalRef.current?.paste?.(text, { mirror: true });
      else toast.error(t("terminal.clipboardReadFailed"));
    } catch {
      toast.error(t("terminal.clipboardReadFailed"));
    }
  }

  function toggleCtrl() {
    setAltActive(false);
    setCtrlActive((v) => !v);
    setShiftActive(false);
  }

  function toggleShift() {
    setAltActive(false);
    setShiftActive((v) => !v);
    setCtrlActive(false);
  }

  function sendArrow(normalSeq: string, appSeq: string, shiftSeq: string) {
    if (shiftActive) {
      send(shiftSeq);
      setShiftActive(false);
      return;
    }
    const appMode =
      terminalRef.current?.getApplicationCursorKeysMode?.() ?? false;
    send(appMode ? appSeq : normalSeq);
  }

  function handleTab() {
    send(shiftActive ? "\x1b[Z" : "\t");
    setShiftActive(false);
  }

  function handleCtrlKey(letter: string) {
    const seq = CTRL_MAP[letter];
    if (seq) send(seq);
    setCtrlActive(false);
  }

  function updateQuickKeys(next: string[]) {
    setQuickKeys(next);
    saveQuickKeys(next);
  }

  return (
    <Pane edge="top" className="md:hidden flex flex-col shrink-0">
      {/* Row 1: special keys */}
      <div className="flex items-center gap-1 px-2 py-1 overflow-x-auto">
        {/* Tools */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              className={cn(KEY_BASE, KEY_NORMAL, KEY_SM)}
              title={t("terminalToolbar.tools")}
              aria-label={t("terminalToolbar.tools")}
            >
              <ToolsIcon className="size-icon" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="start">
            <ToolsMenuItems
              entries={buildToolEntries(t, {
                sessionId,
                hostName,
                handle: () => terminalRef.current,
              })}
              sendKeyLabel={t("terminalTools.keys.title")}
            />
          </DropdownMenuContent>
        </DropdownMenu>

        {/* ESC */}
        <button
          className={cn(KEY_BASE, KEY_NORMAL, KEY_MD)}
          onPointerDown={(e) => {
            e.preventDefault();
            send("\x1b");
          }}
          title={t("mobileKeyboard.esc")}
        >
          {t("mobileKeyboard.esc")}
        </button>

        {/* Tab / back-tab */}
        <button
          className={cn(
            KEY_BASE,
            KEY_NORMAL,
            KEY_MD,
            shiftActive && kit.ringFocus,
          )}
          onPointerDown={(e) => {
            e.preventDefault();
            handleTab();
          }}
          title={shiftActive ? "Shift+Tab" : t("mobileKeyboard.tab")}
        >
          {shiftActive ? t("mobileKeyboard.backTab") : t("mobileKeyboard.tab")}
        </button>

        {/* Paste */}
        <button
          className={cn(KEY_BASE, KEY_NORMAL, KEY_SM)}
          onPointerDown={(e) => {
            e.preventDefault();
            handlePaste();
          }}
          title={t("mobileKeyboard.paste")}
        >
          <PasteIcon className="size-4" />
        </button>

        {/* Ctrl */}
        <button
          className={cn(KEY_BASE, KEY_MD, ctrlActive ? KEY_ACTIVE : KEY_NORMAL)}
          onPointerDown={(e) => {
            e.preventDefault();
            toggleCtrl();
          }}
          title={t("mobileKeyboard.ctrl")}
        >
          {t("mobileKeyboard.ctrl")}
        </button>

        <button
          type="button"
          aria-pressed={altActive}
          className={cn(KEY_BASE, KEY_MD, altActive ? KEY_ACTIVE : KEY_NORMAL)}
          onPointerDown={(event) => {
            event.preventDefault();
            setAltActive(!altActive);
            setCtrlActive(false);
            setShiftActive(false);
          }}
        >
          {t("terminal.alt")}
        </button>
        {/* Shift */}
        <button
          className={cn(
            KEY_BASE,
            KEY_MD,
            shiftActive ? KEY_ACTIVE : KEY_NORMAL,
          )}
          onPointerDown={(e) => {
            e.preventDefault();
            toggleShift();
          }}
          title={t("mobileKeyboard.shift")}
        >
          {t("mobileKeyboard.shift")}
        </button>

        {/* Arrow keys */}
        <button
          className={cn(KEY_BASE, KEY_NORMAL, KEY_SM)}
          onPointerDown={(e) => {
            e.preventDefault();
            sendArrow("\x1b[A", "\x1bOA", "\x1b[1;2A");
          }}
          title={t("mobileKeyboard.arrowUp")}
        >
          <ChevronUpIcon className="size-4" />
        </button>
        <button
          className={cn(KEY_BASE, KEY_NORMAL, KEY_SM)}
          onPointerDown={(e) => {
            e.preventDefault();
            sendArrow("\x1b[B", "\x1bOB", "\x1b[1;2B");
          }}
          title={t("mobileKeyboard.arrowDown")}
        >
          <ChevronDownIcon className="size-4" />
        </button>
        <button
          className={cn(KEY_BASE, KEY_NORMAL, KEY_SM)}
          onPointerDown={(e) => {
            e.preventDefault();
            sendArrow("\x1b[D", "\x1bOD", "\x1b[1;2D");
          }}
          title={t("mobileKeyboard.arrowLeft")}
        >
          <ChevronLeftIcon className="size-4" />
        </button>
        <button
          className={cn(KEY_BASE, KEY_NORMAL, KEY_SM)}
          onPointerDown={(e) => {
            e.preventDefault();
            sendArrow("\x1b[C", "\x1bOC", "\x1b[1;2C");
          }}
          title={t("mobileKeyboard.arrowRight")}
        >
          <ChevronRightIcon className="size-4" />
        </button>

        {/* Home / End */}
        <button
          className={cn(KEY_BASE, KEY_NORMAL, KEY_MD)}
          onPointerDown={(e) => {
            e.preventDefault();
            send("\x1b[H");
          }}
          title={t("mobileKeyboard.home")}
        >
          {t("mobileKeyboard.home")}
        </button>
        <button
          className={cn(KEY_BASE, KEY_NORMAL, KEY_MD)}
          onPointerDown={(e) => {
            e.preventDefault();
            send("\x1b[F");
          }}
          title={t("mobileKeyboard.end")}
        >
          {t("mobileKeyboard.end")}
        </button>

        {/* PgUp / PgDn / Del */}
        <button
          className={cn(KEY_BASE, KEY_NORMAL, KEY_MD)}
          onPointerDown={(e) => {
            e.preventDefault();
            send("\x1b[5~");
          }}
          title={t("mobileKeyboard.pageUp")}
        >
          {t("mobileKeyboard.pageUp")}
        </button>
        <button
          className={cn(KEY_BASE, KEY_NORMAL, KEY_MD)}
          onPointerDown={(e) => {
            e.preventDefault();
            send("\x1b[6~");
          }}
          title={t("mobileKeyboard.pageDown")}
        >
          {t("mobileKeyboard.pageDown")}
        </button>
        <button
          className={cn(KEY_BASE, KEY_NORMAL, KEY_MD)}
          onPointerDown={(e) => {
            e.preventDefault();
            send("\x1b[3~");
          }}
          title={t("mobileKeyboard.delete")}
        >
          {t("mobileKeyboard.delete")}
        </button>
      </div>

      {altActive && (
        <div className="flex overflow-x-auto gap-1 px-2">
          {Array.from("abcdefghijklmnopqrstuvwxyz").map((letter) => (
            <button
              type="button"
              key={letter}
              className={cn(KEY_BASE, KEY_NORMAL, KEY_MD)}
              onPointerDown={(event) => {
                event.preventDefault();
                send(letter);
              }}
            >
              {letter}
            </button>
          ))}
        </div>
      )}
      {/* Ctrl combos panel */}
      {ctrlActive && <CtrlPanel onSend={handleCtrlKey} />}

      {/* Row 2: quick keys */}
      <div className="flex items-center gap-1 px-2 pb-1 overflow-x-auto">
        {quickKeys.map((sym, i) => (
          <button
            key={i}
            className={cn(KEY_BASE, KEY_NORMAL, KEY_MD, "font-mono")}
            onPointerDown={(e) => {
              e.preventDefault();
              send(sym);
            }}
            title={sym}
          >
            {sym}
          </button>
        ))}

        <div className="ml-auto shrink-0">
          <button
            className={cn(KEY_BASE, KEY_NORMAL, KEY_SM)}
            onPointerDown={(e) => {
              e.preventDefault();
              setSheetOpen(true);
            }}
            title={t("mobileKeyboard.editQuickKeys")}
          >
            <PencilIcon className="size-icon" />
          </button>
        </div>
      </div>

      <QuickKeysSheet
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        quickKeys={quickKeys}
        onUpdateKeys={updateQuickKeys}
      />
    </Pane>
  );
}
