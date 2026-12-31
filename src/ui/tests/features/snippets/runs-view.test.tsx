import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { RunsView } from "@/features/snippets/RunsView";
import type { SnippetRun, SnippetsApi } from "@/features/snippets/snippets-api";

const listed: SnippetRun = {
  id: "r1",
  jobId: "j1",
  snippetId: 1,
  snippetName: "Check disk",
  startedAt: "2026-12-30T10:00:00.000Z",
  endedAt: "2026-12-30T10:00:05.000Z",
  state: "done",
  hosts: [
    {
      hostId: 5,
      hostName: "web-1",
      state: "ok",
      exitCode: 0,
      output: "",
      error: null,
      durationMs: 900,
    },
  ],
};

describe("run history", () => {
  it("reads the output of the run that is open", async () => {
    const client = {
      listRuns: vi.fn(async () => ({ runs: [listed] })),
      getRun: vi.fn(async () => ({
        ...listed,
        hosts: [{ ...listed.hosts[0], output: "42% used" }],
      })),
    } as unknown as SnippetsApi;

    render(
      <RunsView
        client={client}
        nav={null}
        openRunId="r1"
        onOpenRun={vi.fn()}
      />,
    );

    expect(await screen.findByText("42% used")).toBeTruthy();
    expect(client.getRun).toHaveBeenCalledWith("r1");
    fireEvent.click(screen.getByText("web-1"));
    expect(screen.getAllByText("42% used")).toHaveLength(2);
  });
});
