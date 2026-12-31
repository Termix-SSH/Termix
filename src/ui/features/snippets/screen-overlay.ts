import type { SnippetSchedule } from "../../../types/snippets/schedules.js";
import type { ShareTarget } from "./SnippetShareView";
import type { Snippet, SnippetFolder } from "./types";

/** What the Snippets page shows instead of the picked snippet. */
export type Overlay =
  | { kind: "edit"; snippet: Snippet | null; folder?: string }
  | { kind: "share"; target: ShareTarget }
  | { kind: "folder"; folder: SnippetFolder | null; editName: string | null }
  | { kind: "hosts"; snippet: Snippet }
  | { kind: "history"; snippetId: number }
  | {
      kind: "schedule";
      snippet: Snippet;
      schedule: SnippetSchedule | null;
    };
