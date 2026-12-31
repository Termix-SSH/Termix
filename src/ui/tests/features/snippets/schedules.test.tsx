import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { SnippetSchedule } from "../../../../types/snippets/schedules";

const ask = vi.hoisted(() => vi.fn(async (_options: object) => true));
const t = (key: string, options?: Record<string, unknown>) =>
  options ? `${key} ${Object.values(options).join(" ")}` : key;

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => ({ t }),
}));
vi.mock("@/app-api", () => ({
  useHosts: () => ({ hosts: [{ id: "1", name: "web", folder: "a / b" }] }),
}));
vi.mock("@/components/surface/surface-hooks", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useConfirm: () => ask,
}));
vi.mock("@/features/snippets/HostPicker", () => ({
  HostPicker: ({ onChange }: { onChange: (ids: number[]) => void }) => (
    <button onClick={() => onChange([1])}>pick-web</button>
  ),
}));

import { setCarefulHosts } from "@/lib/careful-hosts";
import { ScheduleForm } from "@/features/snippets/ScheduleForm";
import { ScheduleSection } from "@/features/snippets/ScheduleSection";
import { repeatText, targetText } from "@/features/snippets/schedule-text";
import type { SnippetsApi } from "@/features/snippets/snippets-api";
import type { Snippet } from "@/features/snippets/types";

afterEach(cleanup);

const SCHEDULE: SnippetSchedule = {
  id: 3,
  snippetId: 7,
  target: { type: "hosts", hostIds: [1] },
  repeat: { kind: "every", minutes: 15 },
  zone: "America/Chicago",
  inputValues: {},
  timeLimitMinutes: 10,
  enabled: true,
  nextRunAt: "2027-01-01T12:00:00.000Z",
  lastRunAt: null,
  lastState: "failed",
  lastError: "No access",
  newerVersion: true,
};
const SNIPPET = { id: 7, name: "backup", content: "echo hi" } as Snippet;

describe("schedule text", () => {
  it("says when and where", () => {
    expect(repeatText({ kind: "hourly", minute: 5 }, t)).toContain("05");
    expect(repeatText({ kind: "daily", hour: 9, minute: 0 }, t)).toContain(
      "9:00 AM",
    );
    expect(
      repeatText({ kind: "weekly", days: [1, 4], hour: 9, minute: 30 }, t),
    ).toContain("schedule.day.1, schedule.day.4");
    expect(repeatText({ kind: "cron", line: "0 3 * * *" }, t)).toContain(
      "0 3 * * *",
    );
    expect(targetText({ type: "folder", folder: "a" }, t)).toContain("a");
    expect(targetText({ type: "tag", tag: "db" }, t)).toContain("db");
  });
});

describe("ScheduleSection", () => {
  it("shows a schedule, turns it off and takes the newer version", async () => {
    const client = {
      listSchedules: vi.fn(async () => ({ schedules: [SCHEDULE] })),
      updateSchedule: vi.fn(async () => SCHEDULE),
      useLatestSchedule: vi.fn(async () => SCHEDULE),
      deleteSchedule: vi.fn(async () => ({ success: true })),
    };
    render(
      <ScheduleSection
        snippetId={7}
        client={client as unknown as SnippetsApi}
        onEdit={() => {}}
      />,
    );
    await screen.findByText("schedule.newer");
    expect(screen.getByText("schedule.lastFailed No access")).toBeTruthy();
    fireEvent.click(screen.getByRole("switch"));
    await waitFor(() =>
      expect(client.updateSchedule).toHaveBeenCalledWith(
        3,
        expect.objectContaining({ enabled: false }),
      ),
    );
    fireEvent.click(screen.getByText("schedule.useLatest"));
    await waitFor(() =>
      expect(client.useLatestSchedule).toHaveBeenCalledWith(3),
    );
  });
});

describe("ScheduleForm", () => {
  function form(snippet = SNIPPET) {
    const client = { createSchedule: vi.fn(async () => SCHEDULE) };
    const onBack = vi.fn();
    render(
      <ScheduleForm
        snippet={snippet}
        schedule={null}
        client={client as unknown as SnippetsApi}
        onBack={onBack}
      />,
    );
    return { client, onBack };
  }

  it("asks for hosts, then saves a daily schedule", async () => {
    const { client, onBack } = form();
    fireEvent.click(screen.getByText("schedule.save"));
    expect(screen.getByText("schedule.pickHosts")).toBeTruthy();
    fireEvent.click(screen.getByText("pick-web"));
    fireEvent.click(screen.getByText("schedule.save"));
    await waitFor(() => expect(onBack).toHaveBeenCalled());
    expect(client.createSchedule).toHaveBeenCalledWith(
      expect.objectContaining({
        snippetId: 7,
        target: { type: "hosts", hostIds: [1] },
        repeat: { kind: "daily", hour: 3, minute: 0 },
        enabled: true,
      }),
    );
  });

  it("asks once when the schedule has a marked host", async () => {
    ask.mockClear();
    setCarefulHosts([{ id: 1, name: "web", careful: true }]);
    ask.mockResolvedValueOnce(false);
    const { client, onBack } = form();
    fireEvent.click(screen.getByText("pick-web"));
    fireEvent.click(screen.getByText("schedule.save"));
    await waitFor(() => expect(ask).toHaveBeenCalledTimes(1));
    expect(client.createSchedule).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("schedule.save"));
    await waitFor(() => expect(onBack).toHaveBeenCalled());
    expect(ask).toHaveBeenCalledTimes(2);
    setCarefulHosts([]);
  });

  it("needs a value for every input", () => {
    const { client } = form({ ...SNIPPET, content: "echo ${INPUT_1}" });
    fireEvent.click(screen.getByText("pick-web"));
    fireEvent.click(screen.getByText("schedule.save"));
    expect(screen.getByText("schedule.fillInputs")).toBeTruthy();
    expect(client.createSchedule).not.toHaveBeenCalled();
  });

  it.each([
    [
      { kind: "every", minutes: 30 },
      { type: "hosts", hostIds: [1] },
    ],
    [
      { kind: "hourly", minute: 5 },
      { type: "folder", folder: "a" },
    ],
    [
      { kind: "daily", hour: 4, minute: 30 },
      { type: "tag", tag: "db" },
    ],
    [
      { kind: "weekly", days: [1, 5], hour: 23, minute: 9 },
      { type: "folder", folder: "a / b" },
    ],
    [
      { kind: "cron", line: "0 3 * * 1-5" },
      { type: "hosts", hostIds: [1] },
    ],
  ] as const)("saves a %j schedule as it was", async (repeat, target) => {
    const client = { updateSchedule: vi.fn(async () => SCHEDULE) };
    const onBack = vi.fn();
    const schedule = {
      ...SCHEDULE,
      repeat,
      target,
      inputValues: { INPUT_1: "x" },
      enabled: false,
    } as unknown as SnippetSchedule;
    render(
      <ScheduleForm
        snippet={{ ...SNIPPET, content: "echo ${INPUT_1}" }}
        schedule={schedule}
        client={client as unknown as SnippetsApi}
        onBack={onBack}
      />,
    );
    fireEvent.click(screen.getByText("schedule.save"));
    await waitFor(() => expect(onBack).toHaveBeenCalled());
    expect(client.updateSchedule).toHaveBeenCalledWith(3, {
      snippetId: 7,
      target,
      repeat,
      zone: "America/Chicago",
      inputValues: { INPUT_1: "x" },
      timeLimitMinutes: 10,
      enabled: false,
    });
  });

  it("saves the days and the cron line as typed", async () => {
    const { client } = form();
    fireEvent.click(screen.getByText("pick-web"));
    fireEvent.click(screen.getByText("settings.advanced"));
    fireEvent.click(screen.getByText("schedule.cron"));
    fireEvent.change(screen.getByLabelText("schedule.cronLine"), {
      target: { value: " 5 4 * * * " },
    });
    fireEvent.change(screen.getByLabelText("schedule.timeLimit"), {
      target: { value: "25" },
    });
    fireEvent.click(screen.getByText("schedule.save"));
    await waitFor(() => expect(client.createSchedule).toHaveBeenCalled());
    expect(client.createSchedule).toHaveBeenCalledWith(
      expect.objectContaining({
        repeat: { kind: "cron", line: "5 4 * * *" },
        timeLimitMinutes: 25,
      }),
    );
  });
});
