import { useEffect, useMemo, useRef } from "react";
import { DropHint, PaneMark } from "@/components/float-line";
import { UploadIcon } from "@/components/icons";
import { ComponentSlot } from "@/shell/ActionSlot";
import { useTranslation } from "@/app-api";
import { TerminalSearchBar } from "../search/TerminalSearchBar";
import { FindAllResults } from "../../terminal-tools/find-all/FindAllResults";
import { TerminalContextMenu } from "../../terminal-tools/TerminalContextMenu";
import { buildToolEntries } from "../../terminal-tools/tool-entries";
import { WatchEditor } from "../../terminal-tools/watch/WatchEditor";
import { BroadcastBar } from "../../terminal-tools/broadcast/BroadcastBar";
import {
  CommandAutocomplete,
  CommandAutosuggestion,
} from "../command-history/CommandAutocomplete";
import { ZmodemBar } from "../ZmodemBar";
import { TERMINAL_OVERLAY_SLOT } from "../terminal-slots";
import { textForCopy } from "../tmux-full-copy";
import { sessionClipboard } from "../session/clipboard";
import { CommandMarkMenu } from "../shell/CommandMarkMenu";
import { createOverlayProps, openToolView } from "../session/session-handle";
import { useSessionState } from "./use-session-state";
import type { TerminalSession } from "../session/terminal-session";

function focusLater(session: TerminalSession) {
  setTimeout(() => session.term?.focus(), 0);
}

function Search({ session }: { session: TerminalSession }) {
  const st = useSessionState(session, (s) => ({
    open: s.showSearch,
    all: s.searchAll,
    query: s.searchQuery,
    caseSensitive: s.searchCaseSensitive,
    wholeWord: s.searchWholeWord,
    regex: s.searchRegex,
    index: s.searchResultIndex,
    count: s.searchResultCount,
  }));
  const inputRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (!st.open) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [st.open]);
  const findOptions = useMemo(
    () => ({
      caseSensitive: st.caseSensitive,
      wholeWord: st.wholeWord,
      regex: st.regex,
    }),
    [st.caseSensitive, st.wholeWord, st.regex],
  );
  const tabId = session.props.sessionTabId;
  const search = session.search;
  return (
    <TerminalSearchBar
      visible={st.open}
      query={st.query}
      onQueryChange={(value) => search.setQuery(value)}
      onFindNext={() => search.run("next")}
      onFindPrevious={() => search.run("previous")}
      onClose={() => search.close()}
      caseSensitive={st.caseSensitive}
      onToggleCaseSensitive={() => search.toggle("searchCaseSensitive")}
      wholeWord={st.wholeWord}
      onToggleWholeWord={() => search.toggle("searchWholeWord")}
      regex={st.regex}
      onToggleRegex={() => search.toggle("searchRegex")}
      resultIndex={st.index}
      resultCount={st.count}
      inputRef={inputRef}
      allTerminals={st.all}
      onToggleAllTerminals={
        tabId ? () => session.set({ searchAll: !st.all }) : undefined
      }
    >
      {st.all && tabId && (
        <FindAllResults query={st.query} options={findOptions} />
      )}
    </TerminalSearchBar>
  );
}

function ContextMenu({ session }: { session: TerminalSession }) {
  const { t } = useTranslation();
  const at = useSessionState(session, (s) => ({ at: s.menuAt })).at;
  const term = session.term;
  const clipboard = sessionClipboard(session);
  const hc = session.props.hostConfig;
  return (
    <TerminalContextMenu
      at={at}
      onClose={() => {
        session.set({ menuAt: null });
        focusLater(session);
      }}
      actions={{
        hasSelection: term?.hasSelection() ?? false,
        onCopy: () => {
          if (!term) return;
          void clipboard.writeTextToClipboard(
            textForCopy(session.fullCopy, term.getSelection()),
          );
        },
        onPaste: () => {
          void clipboard.readTextFromClipboard().then((text) => {
            if (text) session.term?.paste(text);
          });
        },
        onSelectAll: () => session.term?.selectAll(),
        onFind: () => openToolView(session, "find"),
        onClear: () => session.handle.clearScrollback(),
        onCommandBox: () => openToolView(session, "commandBox"),
        // The command box has its own row above.
        tools: at
          ? buildToolEntries(t, {
              sessionId: session.props.sessionTabId,
              hostName: hc.name || hc.ip,
              handle: () => session.handle,
            }).filter((entry) => entry.key !== "commandBox")
          : [],
      }}
    />
  );
}

function Mark({ session }: { session: TerminalSession }) {
  const view = useSessionState(session, (s) => ({ mark: s.mark })).mark;
  if (!view || !session.shell) return null;
  return (
    <CommandMarkMenu
      view={view}
      marks={session.shell.marks}
      onClose={() => {
        session.set({ mark: null });
        focusLater(session);
      }}
    />
  );
}

function Completion({ session }: { session: TerminalSession }) {
  const st = useSessionState(session, (s) => ({
    list: s.autocomplete,
    ghost: s.autosuggestion,
  }));
  return (
    <>
      <CommandAutocomplete
        visible={!!st.list}
        suggestions={st.list?.suggestions ?? []}
        selectedIndex={st.list?.selected ?? 0}
        position={st.list?.position ?? { top: 0, left: 0 }}
        onSelect={(command) => session.autocomplete.select(command)}
      />
      <CommandAutosuggestion
        visible={!st.list && !!st.ghost}
        suggestion={st.ghost?.text ?? ""}
        position={st.ghost?.position ?? { top: 0, left: 0 }}
        style={st.ghost?.style}
      />
    </>
  );
}

/** The mark around a terminal while typing in it goes out to others. */
export function BroadcastEdge({ on }: { on: boolean }) {
  return on ? <PaneMark tone="warn" /> : null;
}

/** The broadcast bar, while typing here goes out to others. */
export function SessionBroadcast({
  session,
  inBroadcast,
}: {
  session: TerminalSession;
  inBroadcast: boolean;
}) {
  const tabId = session.props.sessionTabId;
  const open = useSessionState(session, (s) => ({ box: s.commandBox })).box;
  if (!inBroadcast || !tabId) return null;
  return (
    <BroadcastBar
      tabId={tabId}
      composing={!!open}
      onCompose={() => {
        if (open) session.set({ commandBox: 0 });
        else openToolView(session, "commandBox");
      }}
      onCustomKey={() => openToolView(session, "sendKey")}
    />
  );
}

/**
 * What floats over the terminal text: find, the right click menu, command
 * suggestions, watch rules, file transfers, drops and plugin sign in helpers.
 */
export function SessionOverlays({
  session,
  backgroundColor,
}: {
  session: TerminalSession;
  backgroundColor: string;
}) {
  const { t } = useTranslation();
  const st = useSessionState(session, (s) => ({
    zmodem: s.zmodem,
    dragOver: s.dragOver,
    completion: !!(s.autocomplete || s.autosuggestion),
    menu: !!s.menuAt,
    mark: !!s.mark,
    search: s.showSearch,
    showWatch: s.showWatch,
    shared: s.sessionShared,
    fitted: s.isFitted,
  }));
  const tabId = session.props.sessionTabId;
  const host = session.props.host;
  // Rebuilt once xterm exists, so the slot's input access has a terminal.
  const overlayProps = useMemo(
    () => createOverlayProps(session, backgroundColor),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fitted marks when xterm exists
    [session, backgroundColor, st.fitted],
  );

  return (
    <>
      {st.dragOver && (
        <DropHint>
          <UploadIcon className="text-focus" />
          {t("terminal.fileDropHint")}
        </DropHint>
      )}
      <ZmodemBar
        state={st.zmodem}
        onFiles={(files) => session.zmodem.sendFiles(files)}
        onCancel={() => session.zmodem.abort()}
      />
      <ComponentSlot
        slotId={TERMINAL_OVERLAY_SLOT}
        when={{ host, shared: st.shared }}
        props={overlayProps as unknown as Record<string, unknown>}
      />
      {st.completion && <Completion session={session} />}
      {st.search && <Search session={session} />}
      {st.showWatch && tabId && (
        <WatchEditor
          tabId={tabId}
          onClose={() => {
            session.set({ showWatch: false });
            focusLater(session);
          }}
        />
      )}
      {st.menu && <ContextMenu session={session} />}
      {st.mark && <Mark session={session} />}
    </>
  );
}
