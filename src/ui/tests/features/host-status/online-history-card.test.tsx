import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("@/app-api", () => ({
  useTranslation: () => ({
    t: (key: string, values?: { count?: number }) =>
      values?.count === undefined ? key : `${key}:${values.count}`,
    language: "en",
  }),
}));
const saveFile = vi.hoisted(() => vi.fn());
vi.mock("@/lib/save-file", () => ({ saveFile }));

import {
  createOnlineHistoryCard,
  formatDuration,
} from "@/features/host-status/OnlineHistoryCard";
import type { HistoryApi } from "@/features/host-status/api";
import { DAY_MS } from "../../../../types/host-status/history";

afterEach(() => {
  cleanup();
  saveFile.mockClear();
});

const now = Date.now();

function fakeApi(over: Partial<HistoryApi> = {}): HistoryApi {
  return {
    history: async () => ({
      from: now - 90 * DAY_MS,
      to: now,
      keptDays: 90,
      segments: [
        { from: now - 3 * DAY_MS, to: now - 3_600_000, state: "online" },
        { from: now - 3_600_000, to: now, state: "offline" },
      ],
      outages: [
        { from: now - 3_600_000, to: null, ms: 3_600_000, unstable: false },
      ],
      percent: { "7": 98.6111, "30": 98.6111, "90": null },
    }),
    percents: async () => ({}),
    csv: async () => new Blob(["a"]),
    ...over,
  };
}

describe("formatDuration", () => {
  it("uses the two largest units", () => {
    expect(formatDuration(30_000, "en")).toBe("1 min");
    expect(formatDuration(2 * 3_600_000 + 5 * 60_000, "en")).toBe("2 hr 5 min");
    expect(formatDuration(3 * DAY_MS + 4 * 3_600_000, "en")).toBe(
      "3 days 4 hr",
    );
  });
});

describe("online history card", () => {
  it("shows the percents, a bar a day and the open outage", async () => {
    const Card = createOnlineHistoryCard(fakeApi());
    render(<Card hostId={7} />);
    expect(await screen.findAllByText("98.61%")).toHaveLength(2);
    expect(screen.getByText("-")).toBeTruthy();
    expect(screen.getAllByTestId("day-bar")).toHaveLength(90);
    expect(screen.getByText(/history\.ongoing/)).toBeTruthy();
    fireEvent.click(screen.getByLabelText("history.exportCsv"));
    await vi.waitFor(() =>
      expect(saveFile).toHaveBeenCalledWith(
        "termix-online-7.csv",
        expect.any(Blob),
      ),
    );
  });

  it("says when it can't be loaded", async () => {
    const Card = createOnlineHistoryCard(
      fakeApi({
        history: async () => {
          throw new Error("no");
        },
      }),
    );
    render(<Card hostId={7} />);
    expect(await screen.findByRole("alert")).toBeTruthy();
  });
});
