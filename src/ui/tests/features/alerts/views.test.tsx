import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import type { ReactNode } from "react";

const ui = vi.hoisted(() => ({
  confirm: true,
  mobile: false,
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: { error: ui.toastError, success: ui.toastSuccess },
}));
vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useTranslation: () => ({
    t: (key: string, vars?: Record<string, unknown>) =>
      vars && "name" in vars ? `${key} ${String(vars.name)}` : key,
    language: "en",
  }),
}));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => ui.mobile }));
vi.mock("@/components/surface/surface-hooks", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useConfirm: () => async () => ui.confirm,
}));
// Plain stand-ins for the menus and selects, which jsdom can't open.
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
vi.mock("@/components/row-actions", () => ({
  RowContextMenu: ({ children }: { children: ReactNode }) => <>{children}</>,
  RowMenuButton: ({
    actions,
  }: {
    actions: { id: string; label: string; onSelect: () => void }[];
  }) => (
    <span>
      {actions.map((action) => (
        <button
          key={action.id}
          onClick={(event) => {
            event.stopPropagation();
            action.onSelect();
          }}
        >
          {action.label}
        </button>
      ))}
    </span>
  ),
}));
vi.mock("@/components/inside-row", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  insideRow: () => true,
}));
vi.mock("@/components/dropdown-menu", () => ({
  DropdownMenu: ({ children }: { children: ReactNode }) => <>{children}</>,
  DropdownMenuTrigger: ({ children }: { children: ReactNode }) => (
    <>{children}</>
  ),
  DropdownMenuContent: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  DropdownMenuCheckboxItem: ({
    checked,
    onCheckedChange,
    children,
  }: {
    checked: boolean;
    onCheckedChange: (checked: boolean) => void;
    children: ReactNode;
  }) => (
    <label>
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onCheckedChange(event.target.checked)}
      />
      {children}
    </label>
  ),
}));

import en from "@/locales/en.json";
import { ChannelsView } from "@/features/alerts/ChannelsView";
import { RulesView } from "@/features/alerts/RulesView";
import { matchOptions } from "@/features/alerts/rule-match";
import type { AlertsApi } from "@/features/alerts/api";

afterEach(() => {
  cleanup();
  ui.confirm = true;
  ui.mobile = false;
  ui.toastError.mockReset();
  ui.toastSuccess.mockReset();
});

const webhook = {
  id: 1,
  name: "Ops hook",
  type: "webhook",
  enabled: true,
  usable: true,
};
const phone = {
  id: 2,
  name: "Old phone",
  type: "mobile",
  enabled: false,
  usable: false,
};

function fakeApi(overrides: Partial<Record<keyof AlertsApi, unknown>> = {}) {
  return {
    channels: vi.fn(async () => [webhook, phone]),
    meta: vi.fn(async () => ({ emailAvailable: false })),
    channel: vi.fn(async (id: number) =>
      id === 2
        ? { ...phone, config: { platform: "ios" }, saved: ["token"] }
        : {
            ...webhook,
            config: {
              url: "",
              method: "PUT",
              headers: { "X-Key": "1" },
              allowPrivateNetwork: true,
            },
            saved: ["url"],
            hints: { url: "https://hooks.example" },
          },
    ),
    createChannel: vi.fn(async () => ({ id: 5 })),
    updateChannel: vi.fn(async (id: number) => ({ id })),
    deleteChannel: vi.fn(async () => ({ success: true })),
    testChannel: vi.fn(async () => {}),
    rules: vi.fn(async () => [
      {
        id: 7,
        name: "Disk",
        match: "*",
        minSeverity: "warning",
        channelIds: [1],
        enabled: true,
        repeatMinutes: 0,
        repeatCount: 0,
        escalateChannelId: null,
      },
    ]),
    categories: vi.fn(async () => [
      { source: "host-metrics", category: "host-metrics.disk" },
      { source: "uptime", category: "uptime.down" },
    ]),
    createRule: vi.fn(async () => ({ id: 8 })),
    updateRule: vi.fn(async (id: number) => ({ id })),
    deleteRule: vi.fn(async () => ({ success: true })),
    ...overrides,
  } as unknown as AlertsApi;
}

const tabs = <span>tabs</span>;

describe("ChannelsView", () => {
  it("opens the first channel and tests, turns off and deletes from its row", async () => {
    const api = fakeApi();
    render(<ChannelsView api={api} tabs={tabs} />);
    expect(await screen.findByDisplayValue("Ops hook")).toBeInTheDocument();
    expect(api.channel).toHaveBeenCalledWith(1);
    expect(
      screen.getByPlaceholderText("channels.savedUrl"),
    ).toBeInTheDocument();

    const row = screen.getByText("Ops hook").closest("[data-slot=list-row]")!;
    fireEvent.click(within(row as HTMLElement).getByText("channels.test"));
    await waitFor(() => expect(api.testChannel).toHaveBeenCalledWith(1));
    expect(ui.toastSuccess).toHaveBeenCalledWith("channels.testSent");

    fireEvent.click(within(row as HTMLElement).getByText("channels.turnOff"));
    await waitFor(() =>
      expect(api.updateChannel).toHaveBeenCalledWith(1, { enabled: false }),
    );

    fireEvent.click(within(row as HTMLElement).getByText("actions.delete"));
    await waitFor(() => expect(api.deleteChannel).toHaveBeenCalledWith(1));
  });

  it("adds a channel of another type", async () => {
    const api = fakeApi();
    render(<ChannelsView api={api} tabs={tabs} />);
    await screen.findByDisplayValue("Ops hook");
    fireEvent.click(screen.getByRole("button", { name: /channels.add/ }));
    await waitFor(() =>
      expect(screen.queryByDisplayValue("Ops hook")).not.toBeInTheDocument(),
    );
    fireEvent.change(screen.getByLabelText("channels.type"), {
      target: { value: "telegram" },
    });
    fireEvent.change(screen.getByPlaceholderText("123456:ABC..."), {
      target: { value: "tok" },
    });
    fireEvent.change(screen.getByPlaceholderText("-1001234567890"), {
      target: { value: "42" },
    });
    fireEvent.click(screen.getByRole("button", { name: "actions.save" }));
    expect(await screen.findByText("channels.nameRequired")).toBeVisible();
    expect(api.createChannel).not.toHaveBeenCalled();

    const name = screen.getAllByRole("textbox")[0];
    fireEvent.change(name, { target: { value: "Bot" } });
    fireEvent.click(screen.getByRole("button", { name: "actions.save" }));
    await waitFor(() =>
      expect(api.createChannel).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "Bot",
          type: "telegram",
          enabled: true,
          config: expect.objectContaining({ token: "tok", chatId: "42" }),
        }),
      ),
    );
  });

  it("shows a phone channel without a type picker and says it needs a save", async () => {
    const api = fakeApi();
    render(<ChannelsView api={api} tabs={tabs} />);
    await screen.findByDisplayValue("Ops hook");
    fireEvent.click(screen.getByText("Old phone"));
    expect(await screen.findByDisplayValue("Old phone")).toBeInTheDocument();
    expect(screen.queryByLabelText("channels.type")).not.toBeInTheDocument();
    expect(screen.getAllByText("channels.needsSave").length).toBeGreaterThan(0);
  });

  it("says why channels did not load and tries again", async () => {
    const api = fakeApi();
    const working = api.channels;
    let down = true;
    api.channels = vi.fn(async () => {
      if (down) throw new Error("offline");
      return working();
    });
    render(<ChannelsView api={api} tabs={tabs} />);
    expect(await screen.findByText("offline")).toBeInTheDocument();
    expect(screen.queryByText("channels.empty")).not.toBeInTheDocument();
    down = false;
    fireEvent.click(screen.getByRole("button", { name: "actions.retry" }));
    expect(await screen.findByDisplayValue("Ops hook")).toBeInTheDocument();
  });

  it("keeps unsaved edits when the window gets narrow", async () => {
    const api = fakeApi();
    const view = render(<ChannelsView api={api} tabs={tabs} />);
    const name = await screen.findByDisplayValue("Ops hook");
    fireEvent.change(name, { target: { value: "Half typed" } });
    ui.mobile = true;
    view.rerender(<ChannelsView api={api} tabs={tabs} />);
    ui.mobile = false;
    view.rerender(<ChannelsView api={api} tabs={tabs} />);
    expect(screen.getByDisplayValue("Half typed")).toBeInTheDocument();
    expect(api.channels).toHaveBeenCalledTimes(1);
  });

  it("keeps a channel when the delete is not confirmed", async () => {
    ui.confirm = false;
    const api = fakeApi();
    render(<ChannelsView api={api} tabs={tabs} />);
    await screen.findByDisplayValue("Ops hook");
    const row = screen.getByText("Ops hook").closest("[data-slot=list-row]")!;
    fireEvent.click(within(row as HTMLElement).getByText("actions.delete"));
    await waitFor(() => expect(api.deleteChannel).not.toHaveBeenCalled());
  });
});

describe("RulesView", () => {
  it("does not look empty when rules did not load", async () => {
    render(
      <RulesView
        api={fakeApi({
          rules: vi.fn(async () => {
            throw new Error("offline");
          }),
        })}
        tabs={tabs}
      />,
    );
    expect(await screen.findByText("offline")).toBeInTheDocument();
    expect(screen.queryByText("rules.empty")).not.toBeInTheDocument();
  });

  it("shows the first rule as a sentence and saves a change", async () => {
    const api = fakeApi();
    render(<RulesView api={api} tabs={tabs} />);
    expect(await screen.findByTestId("rule-sentence")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Disk")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("rules.minSeverity"), {
      target: { value: "critical" },
    });
    fireEvent.change(screen.getByLabelText("rules.match"), {
      target: { value: "uptime.*" },
    });
    fireEvent.click(screen.getByRole("button", { name: "actions.save" }));
    await waitFor(() =>
      expect(api.updateRule).toHaveBeenCalledWith(7, {
        name: "Disk",
        match: "uptime.*",
        minSeverity: "critical",
        channelIds: [1],
        enabled: true,
        repeatMinutes: 0,
        repeatCount: 0,
        escalateChannelId: null,
      }),
    );
  });

  it("asks for channels and a name before adding a rule", async () => {
    const api = fakeApi();
    render(<RulesView api={api} tabs={tabs} />);
    await screen.findByDisplayValue("Disk");
    fireEvent.click(screen.getByRole("button", { name: /rules.add/ }));
    await waitFor(() =>
      expect(screen.queryByDisplayValue("Disk")).not.toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: "actions.save" }));
    expect(await screen.findByText("rules.channelRequired")).toBeVisible();
    fireEvent.click(screen.getByLabelText(/Ops hook/));
    fireEvent.click(screen.getByRole("button", { name: "actions.save" }));
    expect(await screen.findByText("rules.nameRequired")).toBeVisible();

    fireEvent.change(screen.getByLabelText("rules.match"), {
      target: { value: "__custom" },
    });
    fireEvent.change(screen.getByPlaceholderText("*"), {
      target: { value: "automations.*" },
    });
    const inputs = screen.getAllByRole("textbox");
    fireEvent.change(inputs[inputs.length - 1], { target: { value: "Ops" } });
    fireEvent.click(screen.getByRole("button", { name: "actions.save" }));
    await waitFor(() =>
      expect(api.createRule).toHaveBeenCalledWith({
        name: "Ops",
        match: "automations.*",
        minSeverity: "warning",
        channelIds: [1],
        enabled: true,
        repeatMinutes: 0,
        repeatCount: 0,
        escalateChannelId: null,
      }),
    );
  });

  it("turns a rule off and deletes it from its row", async () => {
    const api = fakeApi();
    render(<RulesView api={api} tabs={tabs} />);
    await screen.findByDisplayValue("Disk");
    const row = screen.getByText("Disk").closest("[data-slot=list-row]")!;
    fireEvent.click(within(row as HTMLElement).getByText("rules.turnOff"));
    await waitFor(() =>
      expect(api.updateRule).toHaveBeenCalledWith(
        7,
        expect.objectContaining({ enabled: false }),
      ),
    );
    fireEvent.click(within(row as HTMLElement).getByText("actions.delete"));
    await waitFor(() => expect(api.deleteRule).toHaveBeenCalledWith(7));
  });

  it("needs a channel first and reports a failed toggle", async () => {
    const api = fakeApi({
      channels: vi.fn(async () => []),
      updateRule: vi.fn(async () => {
        throw new Error("nope");
      }),
    });
    render(<RulesView api={api} tabs={tabs} />);
    await screen.findByDisplayValue("Disk");
    expect(screen.getByRole("button", { name: /rules.add/ })).toBeDisabled();
    const row = screen.getByText("Disk").closest("[data-slot=list-row]")!;
    fireEvent.click(within(row as HTMLElement).getByText("rules.turnOff"));
    await waitFor(() => expect(ui.toastError).toHaveBeenCalledWith("nope"));
  });

  it("on a phone shows the list first, then the rule with a back arrow", async () => {
    ui.mobile = true;
    render(<RulesView api={fakeApi()} tabs={tabs} />);
    fireEvent.click(await screen.findByText("Disk"));
    expect(await screen.findByDisplayValue("Disk")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "common.back" }));
    expect(screen.queryByDisplayValue("Disk")).not.toBeInTheDocument();
  });
});

describe("matchOptions", () => {
  it("offers everything, each source and each kind", () => {
    const options = matchOptions(["uptime.down", "host-metrics.disk"]);
    expect(options[0]).toBe("*");
    const from = options.indexOf("host-metrics.*");
    expect(options.slice(from, from + 5)).toEqual([
      "host-metrics.*",
      "host-metrics.disk",
      "host-metrics.failed_logins",
      "host-metrics.health_failed",
      "host-metrics.health_recovered",
    ]);
    const plugin = options.indexOf("uptime.*");
    expect(options[plugin + 1]).toBe("uptime.down");
  });

  it("has a name for every kind Termix sends, before the first one arrives", () => {
    const kinds: Record<string, Record<string, string>> = en.features.alerts
      .rules.kinds;
    const named = Object.entries(kinds).flatMap(([source, names]) =>
      Object.keys(names).map((kind) => `${source}.${kind}`),
    );
    const offered = matchOptions([]).filter(
      (option) => option !== "*" && !option.endsWith(".*"),
    );
    expect(named.sort()).toEqual(offered.sort());
  });
});
