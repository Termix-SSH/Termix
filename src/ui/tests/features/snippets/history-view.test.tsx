import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

const t = (key: string) => key;

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => ({ t }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));
vi.mock("@/features/file-manager/components/CodeDiff", () => ({
  CodeDiff: ({
    original,
    modified,
  }: {
    original: string;
    modified: string;
  }) => (
    <div>
      {original} to {modified}
    </div>
  ),
}));

import { HistoryView } from "@/features/snippets/HistoryView";
import type { SnippetsApi } from "@/features/snippets/snippets-api";
import type { Snippet } from "@/features/snippets/types";

afterEach(cleanup);

const SNIPPET = {
  id: 7,
  name: "backup",
  content: "echo new",
  editVersion: { content: "x" },
} as unknown as Snippet;
const VERSION = {
  id: 2,
  content: "echo old",
  description: "before",
  changedBy: "test",
  changedAt: "2026-12-01T00:00:00.000Z",
};

function show(
  versions: unknown[],
  canRestore: boolean,
  restore = vi.fn(async () => SNIPPET),
) {
  const onBack = vi.fn();
  const onRestored = vi.fn(async () => {});
  render(
    <HistoryView
      snippet={SNIPPET}
      client={
        {
          listVersions: async () => ({ versions }),
          restoreVersion: restore,
        } as unknown as SnippetsApi
      }
      canRestore={canRestore}
      onBack={onBack}
      onRestored={onRestored}
    />,
  );
  return { restore, onBack, onRestored };
}

describe("HistoryView", () => {
  it("compares an older version and restores it", async () => {
    const { restore, onBack } = show([VERSION], true);
    await screen.findByText("echo old to echo new");
    fireEvent.click(screen.getByText("history.restore"));
    await waitFor(() => expect(onBack).toHaveBeenCalled());
    expect(restore).toHaveBeenCalledWith(7, 2, SNIPPET.editVersion);
  });

  it("stays open and reloads when the snippet changed meanwhile", async () => {
    const { onBack, onRestored } = show(
      [VERSION],
      true,
      vi.fn(async () => {
        throw { response: { status: 409 } };
      }),
    );
    await screen.findByText("echo old to echo new");
    fireEvent.click(screen.getByText("history.restore"));
    await screen.findByText("history.changed");
    expect(onRestored).toHaveBeenCalled();
    expect(onBack).not.toHaveBeenCalled();
  });

  it("offers no restore to someone who can only look", async () => {
    show([VERSION], false);
    await screen.findByText("echo old to echo new");
    expect(screen.queryByText("history.restore")).toBeNull();
  });

  it("says when there is nothing older", async () => {
    show([], true);
    await screen.findByText("history.empty");
  });
});
