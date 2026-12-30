import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  data: {} as object,
  post: vi.fn(async () => ({ success: true })),
}));
vi.mock("@/features/host-metrics/host-metrics-api", () => ({
  useHostMetricsApi: () => ({ managerPost: m.post }),
}));
vi.mock("@/features/host-metrics/cards/managers/useManagerData", () => ({
  useManagerData: () => ({
    data: m.data,
    loading: false,
    error: null,
    refresh: vi.fn(),
  }),
  extractError: () => ({ message: "error" }),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, params?: object) =>
      params ? [key, ...Object.values(params)].join(" ") : key,
  }),
  initReactI18next: { type: "3rdParty", init: () => {} },
}));

import { HealthCheckCard } from "@/features/host-metrics/cards/managers/HealthCheckCard";

const k = (name: string) => `hostMetrics.managers.${name}`;

beforeEach(() => {
  m.post.mockClear();
  m.data = {
    checks: [
      { id: "a", name: "web", type: "tcp", target: "10.0.0.1", port: 80 },
    ],
    results: [],
    history: [],
  };
});
afterEach(cleanup);

describe("HealthCheckCard", () => {
  it("reads a disk chart in percent, not milliseconds", () => {
    const row = { checkId: "d", ts: "2026-12-01 00:00:00", ok: true };
    m.data = {
      checks: [
        { id: "d", name: "root", type: "disk", target: "/", kind: "space" },
      ],
      results: [],
      history: [
        { ...row, latencyMs: null, detail: "40%" },
        { ...row, latencyMs: null, detail: "41%" },
      ],
    };
    render(<HealthCheckCard hostId={3} />);
    const label = screen.getByRole("img").getAttribute("aria-label");
    expect(label).toBe("common.chartTrend 40% 40% 41%");
  });

  it("turns a check into a disk check with limits and saves it", async () => {
    render(<HealthCheckCard hostId={3} />);
    fireEvent.click(screen.getByText("common.edit"));
    fireEvent.change(screen.getByDisplayValue("TCP"), {
      target: { value: "disk" },
    });
    expect(screen.getByPlaceholderText(k("healthPath"))).toHaveValue("/");
    fireEvent.change(screen.getByPlaceholderText(k("healthPath")), {
      target: { value: "/var" },
    });
    fireEvent.change(screen.getByPlaceholderText(k("healthCrit")), {
      target: { value: "95" },
    });
    fireEvent.click(screen.getByText("common.save"));
    await waitFor(() => expect(m.post).toHaveBeenCalled());
    const [hostId, , body, action] = m.post.mock.calls[0] as unknown as [
      number,
      string,
      { checks: object[] },
      string,
    ];
    expect([hostId, action]).toEqual([3, "config"]);
    expect(body.checks[0]).toMatchObject({
      type: "disk",
      target: "/var",
      kind: "inodes",
      warn: 80,
      crit: 95,
    });
  });

  it("does not keep the path as an address when the type changes back", () => {
    render(<HealthCheckCard hostId={3} />);
    fireEvent.click(screen.getByText("common.edit"));
    fireEvent.change(screen.getByDisplayValue("TCP"), {
      target: { value: "disk" },
    });
    fireEvent.change(screen.getByDisplayValue(k("healthDisk")), {
      target: { value: "http" },
    });
    expect(screen.getByPlaceholderText(k("healthTarget"))).toHaveValue("");
  });

  it("shows the percent a disk check found", () => {
    m.data = {
      checks: [
        {
          id: "a",
          name: "root inodes",
          type: "disk",
          target: "/",
          kind: "inodes",
        },
      ],
      results: [
        { checkId: "a", ok: true, latencyMs: 4, detail: "83%", level: "warn" },
      ],
      history: [],
    };
    render(<HealthCheckCard hostId={3} />);
    expect(screen.getByText("83%")).toHaveClass("text-warn");
    expect(screen.queryByText("4ms")).toBeNull();
  });
});
