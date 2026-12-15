import type { SearchAddon, ISearchOptions } from "@xterm/addon-search";
import type { TerminalSession } from "./terminal-session";
import { themeColors } from "./terminal-options";

/** Find in this terminal. The search addon loads the first time it opens. */
export class TerminalSearch {
  private addon: SearchAddon | null = null;
  private loading: Promise<SearchAddon | null> | null = null;
  private disposeResults: (() => void) | null = null;

  constructor(private readonly s: TerminalSession) {}

  private load(): Promise<SearchAddon | null> {
    if (this.addon) return Promise.resolve(this.addon);
    this.loading ??= import("@xterm/addon-search").then(({ SearchAddon }) => {
      const term = this.s.term;
      if (!term || this.s.disposed) return null;
      const addon = new SearchAddon();
      term.loadAddon(addon);
      const sub = addon.onDidChangeResults(({ resultIndex, resultCount }) =>
        this.s.set({
          searchResultIndex: resultIndex,
          searchResultCount: resultCount,
        }),
      );
      this.disposeResults = () => sub.dispose();
      this.addon = addon;
      return addon;
    });
    return this.loading;
  }

  private options(): ISearchOptions {
    const st = this.s.state;
    const colors = themeColors(this.s);
    return {
      caseSensitive: st.searchCaseSensitive,
      wholeWord: st.searchWholeWord,
      regex: st.searchRegex,
      incremental: true,
      decorations: {
        matchBackground: `${colors.yellow}55`,
        matchBorder: colors.yellow,
        matchOverviewRuler: colors.yellow,
        activeMatchBackground: `${colors.foreground}33`,
        activeMatchBorder: colors.foreground,
        activeMatchColorOverviewRuler: colors.foreground,
      },
    };
  }

  run(direction: "next" | "previous", query = this.s.state.searchQuery): void {
    if (!query) return;
    void this.load().then((addon) => {
      if (!addon) return;
      if (direction === "next") addon.findNext(query, this.options());
      else addon.findPrevious(query, { ...this.options(), incremental: false });
    });
  }

  open(all = false): void {
    this.s.set({ showSearch: true, searchAll: all });
    const query = this.s.state.searchQuery;
    if (query) this.run("next", query);
    else void this.load();
  }

  private clearResults(): void {
    this.addon?.clearDecorations();
    this.s.set({ searchResultIndex: -1, searchResultCount: 0 });
  }

  close(): void {
    this.clearResults();
    this.s.set({ showSearch: false });
    setTimeout(() => this.s.term?.focus(), 0);
  }

  setQuery(value: string): void {
    this.s.set({ searchQuery: value });
    if (!value) this.clearResults();
    else this.run("next", value);
  }

  toggle(
    flag: "searchCaseSensitive" | "searchWholeWord" | "searchRegex",
  ): void {
    this.s.set({ [flag]: !this.s.state[flag] });
    this.run("next");
  }

  dispose(): void {
    this.disposeResults?.();
    this.addon = null;
    this.loading = null;
  }
}
