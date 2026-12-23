import { afterEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

const app = vi.hoisted(() => ({
  hosts: [] as Record<string, unknown>[],
  client: {
    get: vi.fn(),
    post: vi.fn(),
    delete: vi.fn(),
  },
}));

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useTranslation: () => ({
    t: (key: string, vars?: Record<string, unknown>) =>
      vars ? `${key} ${Object.values(vars).join(" ")}` : key,
    language: "en",
  }),
  usePluginApi: () => app.client,
  useHosts: () => ({ hosts: app.hosts, loaded: true }),
}));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));
vi.mock("@/components/surface/surface-scope", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useConfirm: () => async () => true,
}));
vi.mock("@/components/panel-layout", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ToolbarSelect: ({
    label,
    value,
    onChange,
    options,
  }: {
    label: string;
    value: string;
    onChange: (value: string) => void;
    options: { value: string; label: string }[];
  }) => (
    <select
      aria-label={label}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    >
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  ),
}));

import { createAlertsApi } from "@/features/alerts/api";
import { DeliveryTimes } from "@/features/alerts/DeliveryTimes";
import { MaintenanceView } from "@/features/alerts/MaintenanceView";
import { MuteDialog } from "@/features/alerts/MuteDialog";
import { createMaintenanceStore } from "@/features/alerts/maintenance-store";
import { canMute, folderPaths } from "@/features/alerts/maintenance-targets";

const events = () => {
  const handlers = new Map<string, () => void>();
  return {
    client: {
      on: (name: string, handler: () => void) => {
        handlers.set(name, handler);
        return () => handlers.delete(name);
      },
    } as never,
    fire: (name: string) => handlers.get(name)?.(),
  };
};

const MUTED = {
  hostId: 1,
  windowId: 3,
  until: "2027-01-13T14:00:00Z",
  by: "alice",
  reason: "updates",
};

const makeStore = (muted = [MUTED]) => {
  const stream = events();
  const loadMuted = vi.fn(async () => muted);
  const store = createMaintenanceStore({ events: stream.client, loadMuted });
  return { store, stream, loadMuted };
};

afterEach(() => {
  cleanup();
  app.hosts = [];
  app.client.get.mockReset();
  app.client.post.mockReset();
  app.client.delete.mockReset();
});

describe("maintenance targets", () => {
  it("lists folders with their parents and checks edit rights", () => {
    expect(
      folderPaths([{ folder: "Home / Lab" }, { folder: undefined }]),
    ).toEqual(["Home", "Home / Lab"]);
    expect(canMute({ isShared: false })).toBe(true);
    expect(canMute({ isShared: true, permissionLevel: "view" })).toBe(false);
    expect(canMute({ isShared: true, permissionLevel: "edit" })).toBe(true);
  });
});

describe("the maintenance store", () => {
  it("loads muted hosts and reloads when a window changes", async () => {
    const { store, stream, loadMuted } = makeStore();
    store.start();
    await waitFor(() => expect(store.muted(1)).toEqual(MUTED));
    expect(store.muted(2)).toBeNull();
    stream.fire("maintenance");
    expect(store.version()).toBe(1);
    await waitFor(() => expect(loadMuted).toHaveBeenCalledTimes(2));
    store.stop();
  });
});

describe("MuteDialog", () => {
  it("mutes the host it was opened for", async () => {
    const { store } = makeStore([]);
    app.hosts = [{ id: "1", name: "web", ip: "10.0.0.5", folder: "Home" }];
    app.client.post.mockResolvedValue({ data: {} });
    store.open({ hostId: 1 });
    render(<MuteDialog store={store} target={{ hostId: 1 }} />);
    expect(screen.getByText("maintenance.titleFor web")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("maintenance.when"), {
      target: { value: "4h" },
    });
    fireEvent.change(screen.getByLabelText("maintenance.reason"), {
      target: { value: "updates" },
    });
    fireEvent.click(screen.getByRole("button", { name: "maintenance.mute" }));
    await waitFor(() =>
      expect(app.client.post).toHaveBeenCalledWith("/maintenance", {
        hostId: 1,
        minutes: 240,
        reason: "updates",
      }),
    );
    await waitFor(() => expect(store.request()).toBeNull());
  });

  it("asks for a target and a time, and sends a weekly window", async () => {
    const { store } = makeStore([]);
    app.hosts = [{ id: "1", name: "web", ip: "10.0.0.5", folder: "Home" }];
    app.client.post.mockResolvedValue({ data: {} });
    render(<MuteDialog store={store} target={{}} />);
    const mute = screen.getByRole("button", { name: "maintenance.mute" });
    fireEvent.click(mute);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "maintenance.pickTarget",
    );

    fireEvent.change(screen.getByLabelText("maintenance.target"), {
      target: { value: "folder:Home" },
    });
    fireEvent.change(screen.getByLabelText("maintenance.when"), {
      target: { value: "until" },
    });
    fireEvent.click(mute);
    expect(screen.getByRole("alert")).toHaveTextContent("maintenance.badTime");

    fireEvent.change(screen.getByLabelText("maintenance.when"), {
      target: { value: "repeat" },
    });
    fireEvent.click(screen.getByRole("checkbox", { name: "Saturday" }));
    fireEvent.click(mute);
    await waitFor(() =>
      expect(app.client.post).toHaveBeenCalledWith("/maintenance", {
        folder: "Home",
        repeat: expect.objectContaining({
          days: [0, 6],
          from: "02:00",
          to: "04:00",
        }),
      }),
    );
  });

  it("shows an active mute and ends it", async () => {
    const { store } = makeStore();
    store.start();
    await waitFor(() => expect(store.muted(1)).not.toBeNull());
    app.client.delete.mockRejectedValueOnce(new Error("nope"));
    app.client.delete.mockResolvedValue({ data: {} });
    render(<MuteDialog store={store} target={{ hostId: 1 }} />);
    expect(screen.getByText(/maintenance.mutedBy alice/)).toBeInTheDocument();
    const end = screen.getByRole("button", { name: "maintenance.end" });
    fireEvent.click(end);
    expect(await screen.findByRole("alert")).toHaveTextContent("nope");
    fireEvent.click(end);
    await waitFor(() =>
      expect(app.client.delete).toHaveBeenLastCalledWith("/maintenance/3"),
    );
    store.stop();
  });
});

describe("MaintenanceView", () => {
  it("lists windows with who and why, and ends one", async () => {
    const { store } = makeStore([]);
    app.client.get.mockResolvedValue({
      data: [
        {
          id: 3,
          hostId: 1,
          hostName: "web",
          folder: null,
          reason: "updates",
          createdBy: "alice",
          endsAt: "2027-01-13T14:00:00Z",
          repeat: null,
          active: true,
          until: "2027-01-13T14:00:00Z",
          canRemove: true,
        },
        {
          id: 4,
          hostId: null,
          folder: "Home",
          reason: null,
          createdBy: "bob",
          repeat: { days: [0], from: "02:00", to: "04:00", zone: "UTC" },
          active: false,
          until: null,
          canRemove: false,
        },
      ],
    });
    app.client.delete.mockResolvedValue({ data: {} });
    render(
      <MaintenanceView
        api={createAlertsApi(app.client as never)}
        store={store}
        tabs={null}
      />,
    );
    expect(await screen.findByText("web")).toBeInTheDocument();
    expect(screen.getByText("updates")).toBeInTheDocument();
    expect(
      screen.getByText("maintenance.folderTarget Home"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("schedule.window Sun 02:00 04:00"),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /maintenance.add/ }));
    expect(store.request()).toEqual({});

    act(() => store.changed());
    await waitFor(() => expect(app.client.get).toHaveBeenCalledTimes(2));
  });
});

describe("DeliveryTimes", () => {
  it("turns quiet hours and a summary on", () => {
    const onQuiet = vi.fn();
    const onSummary = vi.fn();
    render(
      <DeliveryTimes
        quiet={null}
        summary={null}
        onQuiet={onQuiet}
        onSummary={onSummary}
      />,
    );
    fireEvent.click(screen.getByRole("switch", { name: "channels.quiet" }));
    expect(onQuiet).toHaveBeenCalledWith(
      expect.objectContaining({ from: "22:00", to: "07:00" }),
    );
    fireEvent.change(screen.getByLabelText("channels.summary"), {
      target: { value: "weekly" },
    });
    expect(onSummary).toHaveBeenCalledWith(
      expect.objectContaining({ every: "weekly", urgent: true }),
    );
  });

  it("edits a saved summary", () => {
    const onSummary = vi.fn();
    const summary = {
      every: "weekly" as const,
      day: 1,
      time: "08:00",
      zone: "UTC",
      urgent: true,
      sendEmpty: false,
    };
    render(
      <DeliveryTimes
        quiet={null}
        summary={summary}
        onQuiet={vi.fn()}
        onSummary={onSummary}
      />,
    );
    fireEvent.change(screen.getByLabelText("channels.summaryDay"), {
      target: { value: "5" },
    });
    fireEvent.change(screen.getByLabelText("channels.summaryTime"), {
      target: { value: "09:30" },
    });
    fireEvent.click(
      screen.getByRole("switch", { name: "channels.summaryEmpty" }),
    );
    fireEvent.change(screen.getByLabelText("channels.summary"), {
      target: { value: "off" },
    });
    expect(onSummary.mock.calls.map(([value]) => value)).toEqual([
      { ...summary, day: 5 },
      { ...summary, time: "09:30" },
      { ...summary, sendEmpty: true },
      null,
    ]);
  });
});
