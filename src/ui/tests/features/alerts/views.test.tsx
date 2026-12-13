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
import { Children, createContext, useContext, type ReactNode } from "react";

const ui = vi.hoisted(() => ({
  confirm: true,
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: { error: ui.toastError, success: ui.toastSuccess },
}));

vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useTranslation: () => ({ t: (key: string) => key }),
  useSettings: () => ({ values: { alwaysShowActions: true } }),
}));

// Plain stand-ins for core parts, one object shared by every module mock.
function uiParts(): Record<string, unknown> {
  return (uiParts.cache ??= build());
  function build() {
    const SelectCtx = createContext<(value: string) => void>(() => {});
    const pass = ({ children }: { children?: ReactNode }) => <>{children}</>;
    const toggle = ({
      checked,
      onCheckedChange,
      ...rest
    }: {
      checked?: boolean;
      onCheckedChange?: (checked: boolean) => void;
      "aria-label"?: string;
    }) => (
      <input
        type="checkbox"
        aria-label={rest["aria-label"] ?? "toggle"}
        checked={!!checked}
        onChange={(event) => onCheckedChange?.(event.target.checked)}
      />
    );
    return {
      Input: (props: Record<string, unknown>) => <input {...props} />,
      PasswordInput: (props: Record<string, unknown>) => <input {...props} />,
      Textarea: (props: Record<string, unknown>) => <textarea {...props} />,
      Switch: toggle,
      Checkbox: toggle,
      cn: (...parts: unknown[]) => parts.filter(Boolean).join(" "),
      useConfirm: () => async () => ui.confirm,
      InlineView: ({
        open,
        title,
        footer,
        children,
      }: {
        open: boolean;
        title: ReactNode;
        footer?: ReactNode;
        children: ReactNode;
      }) =>
        open ? (
          <section data-testid="view" aria-label={String(title)}>
            {children}
            {footer}
          </section>
        ) : null,
      FormFooter: ({
        onCancel,
        onSave,
      }: {
        onCancel: () => void;
        onSave: () => void;
      }) => (
        <>
          <button onClick={onCancel}>footer-cancel</button>
          <button onClick={onSave}>footer-save</button>
        </>
      ),
      AddButton: ({
        label,
        disabled,
        onClick,
      }: {
        label: string;
        disabled?: boolean;
        onClick: () => void;
      }) => (
        <button disabled={disabled} onClick={onClick}>
          {label}
        </button>
      ),
      EmptyState: ({ title }: { title: string }) => <p>{title}</p>,
      LoadingState: () => <p>loading</p>,
      ToolbarBand: pass,
      ListBadge: ({ children }: { children?: ReactNode }) => (
        <span>{children}</span>
      ),
      PanelList: ({
        empty,
        children,
      }: {
        empty: ReactNode;
        children?: ReactNode;
      }) => <div>{Children.toArray(children).length ? children : empty}</div>,
      ListRow: ({
        title,
        meta,
        badges,
        trailing,
        children,
        onClick,
      }: {
        title: string;
        meta?: ReactNode;
        badges?: ReactNode;
        trailing?: ReactNode;
        children?: ReactNode;
        onClick: () => void;
      }) => (
        <div data-testid="row">
          <button onClick={onClick}>{title}</button>
          {meta}
          {badges}
          {trailing}
          {children}
        </div>
      ),
      ListRowAction: ({
        label,
        disabled,
        onClick,
        children,
      }: {
        label: string;
        disabled?: boolean;
        onClick: () => void;
        children?: ReactNode;
      }) => (
        <button aria-label={label} disabled={disabled} onClick={onClick}>
          {children}
        </button>
      ),
      Select: ({
        onValueChange,
        children,
      }: {
        onValueChange: (value: string) => void;
        children: ReactNode;
      }) => (
        <SelectCtx.Provider value={onValueChange}>
          {children}
        </SelectCtx.Provider>
      ),
      SelectTrigger: pass,
      SelectValue: () => null,
      SelectContent: pass,
      SelectItem: ({
        value,
        children,
      }: {
        value: string;
        children: ReactNode;
      }) => {
        const pick = useContext(SelectCtx);
        return <button onClick={() => pick(value)}>{children}</button>;
      },
    };
  }
}
uiParts.cache = undefined as Record<string, unknown> | undefined;
vi.mock("@/components/input", async (importOriginal) => {
  const parts = uiParts();
  return {
    ...(await importOriginal<object>()),
    Input: parts.Input,
  };
});
vi.mock("@/components/password-input", async (importOriginal) => {
  const parts = uiParts();
  return {
    ...(await importOriginal<object>()),
    PasswordInput: parts.PasswordInput,
  };
});
vi.mock("@/components/textarea", async (importOriginal) => {
  const parts = uiParts();
  return {
    ...(await importOriginal<object>()),
    Textarea: parts.Textarea,
  };
});
vi.mock("@/components/switch", async (importOriginal) => {
  const parts = uiParts();
  return {
    ...(await importOriginal<object>()),
    Switch: parts.Switch,
  };
});
vi.mock("@/components/checkbox", async (importOriginal) => {
  const parts = uiParts();
  return {
    ...(await importOriginal<object>()),
    Checkbox: parts.Checkbox,
  };
});
vi.mock("@/lib/utils", async (importOriginal) => {
  const parts = uiParts();
  return {
    ...(await importOriginal<object>()),
    cn: parts.cn,
  };
});
vi.mock("@/components/surface/surface-scope", async (importOriginal) => {
  const parts = uiParts();
  return {
    ...(await importOriginal<object>()),
    useConfirm: parts.useConfirm,
    InlineView: parts.InlineView,
  };
});
vi.mock("@/components/list-kit", async (importOriginal) => {
  const parts = uiParts();
  return {
    ...(await importOriginal<object>()),
    FormFooter: parts.FormFooter,
    AddButton: parts.AddButton,
    ListBadge: parts.ListBadge,
    PanelList: parts.PanelList,
    ListRow: parts.ListRow,
    ListRowAction: parts.ListRowAction,
  };
});
vi.mock("@/components/empty-state", async (importOriginal) => {
  const parts = uiParts();
  return {
    ...(await importOriginal<object>()),
    EmptyState: parts.EmptyState,
  };
});
vi.mock("@/components/loading-state", async (importOriginal) => {
  const parts = uiParts();
  return {
    ...(await importOriginal<object>()),
    LoadingState: parts.LoadingState,
  };
});
vi.mock("@/components/panel-layout", async (importOriginal) => {
  const parts = uiParts();
  return {
    ...(await importOriginal<object>()),
    ToolbarBand: parts.ToolbarBand,
  };
});
vi.mock("@/components/select", async (importOriginal) => {
  const parts = uiParts();
  return {
    ...(await importOriginal<object>()),
    Select: parts.Select,
    SelectTrigger: parts.SelectTrigger,
    SelectValue: parts.SelectValue,
    SelectContent: parts.SelectContent,
    SelectItem: parts.SelectItem,
  };
});

import { ChannelsView } from "@/features/alerts/ChannelsView";
import { RulesView } from "@/features/alerts/RulesView";
import type { AlertsApi } from "@/features/alerts/api";

afterEach(() => {
  cleanup();
  ui.confirm = true;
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
const broken = {
  id: 2,
  name: "Old phone",
  type: "mobile",
  enabled: false,
  usable: false,
};

function fakeApi(overrides: Partial<Record<keyof AlertsApi, unknown>> = {}) {
  return {
    channels: vi.fn(async () => [webhook, broken]),
    meta: vi.fn(async () => ({ emailAvailable: false })),
    channel: vi.fn(async (id: number) =>
      id === 2
        ? {
            ...broken,
            config: { platform: "ios" },
            saved: ["token"],
          }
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
    createChannel: vi.fn(async () => ({})),
    updateChannel: vi.fn(async () => ({})),
    deleteChannel: vi.fn(async () => ({ success: true })),
    testChannel: vi.fn(async () => {}),
    rules: vi.fn(async () => [
      {
        id: 7,
        name: "Disk",
        match: "*",
        minSeverity: "warning",
        channelIds: [1, 9],
        enabled: true,
      },
    ]),
    categories: vi.fn(async () => [
      { source: "host-metrics", category: "disk" },
      { source: "uptime", category: "disk" },
    ]),
    createRule: vi.fn(async () => ({})),
    updateRule: vi.fn(async () => ({})),
    deleteRule: vi.fn(async () => ({ success: true })),
    ...overrides,
  } as unknown as AlertsApi;
}

describe("ChannelsView", () => {
  it("lists channels and runs test, toggle and delete", async () => {
    const api = fakeApi();
    const onChanged = vi.fn();
    render(<ChannelsView api={api} onChanged={onChanged} />);
    expect(await screen.findByText("Ops hook")).toBeInTheDocument();
    expect(screen.getByText("channels.needsSave")).toBeInTheDocument();

    fireEvent.click(screen.getAllByLabelText("channels.test")[0]);
    await waitFor(() => expect(api.testChannel).toHaveBeenCalledWith(1));
    expect(ui.toastSuccess).toHaveBeenCalledWith("channels.testSent");

    fireEvent.click(screen.getAllByLabelText("channels.enabled")[1]);
    await waitFor(() =>
      expect(api.updateChannel).toHaveBeenCalledWith(2, { enabled: true }),
    );

    fireEvent.click(screen.getAllByLabelText("actions.delete")[0]);
    await waitFor(() => expect(api.deleteChannel).toHaveBeenCalledWith(1));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it("shows errors from failed calls and keeps rows when delete is refused", async () => {
    const api = fakeApi({
      testChannel: vi.fn(async () => {
        throw new Error("bad url");
      }),
      updateChannel: vi.fn(async () => {
        throw new Error("nope");
      }),
    });
    ui.confirm = false;
    render(<ChannelsView api={api} />);
    await screen.findByText("Ops hook");
    fireEvent.click(screen.getAllByLabelText("channels.test")[0]);
    await waitFor(() =>
      expect(ui.toastError).toHaveBeenCalledWith("channels.testFailed"),
    );
    fireEvent.click(screen.getAllByLabelText("channels.enabled")[0]);
    await waitFor(() => expect(ui.toastError).toHaveBeenCalledWith("nope"));
    fireEvent.click(screen.getAllByLabelText("actions.delete")[0]);
    await Promise.resolve();
    expect(api.deleteChannel).not.toHaveBeenCalled();
  });

  it("shows the empty state and a load error", async () => {
    const api = fakeApi({
      channels: vi.fn(async () => {
        throw new Error("offline");
      }),
    });
    render(<ChannelsView api={api} />);
    expect(await screen.findByText("channels.empty")).toBeInTheDocument();
    expect(ui.toastError).toHaveBeenCalledWith("offline");
  });
});

describe("ChannelDialog", () => {
  it("creates a channel after visiting every type", async () => {
    const api = fakeApi();
    const onChanged = vi.fn();
    render(<ChannelsView api={api} onChanged={onChanged} />);
    await screen.findByText("Ops hook");
    fireEvent.click(screen.getByText("channels.add"));
    const view = screen.getByTestId("view");

    fireEvent.click(within(view).getByText("footer-save"));
    expect(ui.toastError).toHaveBeenCalledWith("channels.nameRequired");

    expect(within(view).getByText("channels.types.email")).toBeDisabled();
    for (const type of [
      "ntfy",
      "discord",
      "telegram",
      "slack",
      "teams",
      "gotify",
      "pushover",
      "matrix",
      "webhook",
    ]) {
      fireEvent.click(within(view).getByText(`channels.types.${type}`));
      for (const box of within(view).queryAllByRole("textbox")) {
        fireEvent.change(box, { target: { value: `${type} value` } });
      }
    }
    fireEvent.click(within(view).getByText("PUT"));
    fireEvent.change(within(view).getAllByRole("textbox")[0], {
      target: { value: "New hook" },
    });
    fireEvent.click(within(view).getByLabelText("toggle"));
    fireEvent.click(within(view).getByText("footer-save"));
    await waitFor(() => expect(api.createChannel).toHaveBeenCalled());
    const input = vi.mocked(api.createChannel).mock.calls[0][0];
    expect(input).toMatchObject({
      name: "New hook",
      type: "webhook",
      config: { method: "PUT", allowPrivateNetwork: true },
    });
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it("edits a saved channel and keeps hidden secrets", async () => {
    const api = fakeApi({
      updateChannel: vi
        .fn()
        .mockRejectedValueOnce(new Error("save failed"))
        .mockResolvedValue({}),
    });
    render(<ChannelsView api={api} />);
    await screen.findByText("Ops hook");
    fireEvent.click(screen.getByText("Ops hook"));
    await waitFor(() => expect(api.channel).toHaveBeenCalledWith(1));
    const view = screen.getByTestId("view");
    expect(
      await within(view).findByPlaceholderText("channels.savedUrl"),
    ).toBeInTheDocument();
    fireEvent.click(within(view).getByText("footer-save"));
    await waitFor(() =>
      expect(ui.toastError).toHaveBeenCalledWith("save failed"),
    );
    fireEvent.click(within(view).getByText("footer-save"));
    await waitFor(() => expect(api.updateChannel).toHaveBeenCalledTimes(2));
  });

  it("shows a mobile channel without the type picker and closes on cancel", async () => {
    const api = fakeApi();
    render(<ChannelsView api={api} />);
    await screen.findByText("Old phone");
    fireEvent.click(screen.getAllByLabelText("channels.edit")[1]);
    const view = screen.getByTestId("view");
    expect(await within(view).findByText("channels.mobileHint")).toBeVisible();
    fireEvent.click(within(view).getByText("footer-cancel"));
    expect(screen.queryByTestId("view")).toBeNull();
  });

  it("reports a channel that fails to load", async () => {
    const api = fakeApi({
      channel: vi.fn(async () => {
        throw new Error("gone");
      }),
    });
    render(<ChannelsView api={api} />);
    await screen.findByText("Ops hook");
    fireEvent.click(screen.getByText("Ops hook"));
    await waitFor(() => expect(ui.toastError).toHaveBeenCalledWith("gone"));
  });
});

describe("RulesView", () => {
  it("lists rules and runs toggle, edit and delete", async () => {
    const api = fakeApi();
    render(<RulesView api={api} />);
    expect(await screen.findByText("Disk")).toBeInTheDocument();
    expect(screen.getByText("rules.summary")).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText("rules.enabled"));
    await waitFor(() =>
      expect(api.updateRule).toHaveBeenCalledWith(7, {
        name: "Disk",
        match: "*",
        minSeverity: "warning",
        channelIds: [1, 9],
        enabled: false,
      }),
    );

    fireEvent.click(screen.getByLabelText("rules.edit"));
    const view = screen.getByTestId("view");
    fireEvent.click(within(view).getByText("severity.critical"));
    fireEvent.change(within(view).getByPlaceholderText("*"), {
      target: { value: "disk" },
    });
    fireEvent.click(within(view).getByText("footer-save"));
    await waitFor(() =>
      expect(api.updateRule).toHaveBeenLastCalledWith(
        7,
        expect.objectContaining({ match: "disk", minSeverity: "critical" }),
      ),
    );

    fireEvent.click(screen.getByLabelText("actions.delete"));
    await waitFor(() => expect(api.deleteRule).toHaveBeenCalledWith(7));
  });

  it("checks name and channels before creating a rule", async () => {
    const api = fakeApi({ rules: vi.fn(async () => []) });
    render(<RulesView api={api} />);
    expect(await screen.findByText("rules.empty")).toBeInTheDocument();
    fireEvent.click(screen.getByText("rules.add"));
    const view = screen.getByTestId("view");
    fireEvent.click(within(view).getByText("footer-save"));
    expect(ui.toastError).toHaveBeenCalledWith("rules.nameRequired");
    fireEvent.change(within(view).getAllByRole("textbox")[0], {
      target: { value: "Everything" },
    });
    fireEvent.click(within(view).getByText("footer-save"));
    expect(ui.toastError).toHaveBeenCalledWith("rules.channelRequired");
    const boxes = within(view).getAllByLabelText("toggle");
    fireEvent.click(boxes[1]);
    fireEvent.click(boxes[0]);
    fireEvent.click(boxes[1]);
    fireEvent.click(within(view).getByText("footer-save"));
    await waitFor(() =>
      expect(api.createRule).toHaveBeenCalledWith(
        expect.objectContaining({ name: "Everything", channelIds: [1] }),
      ),
    );
    await waitFor(() => expect(screen.queryByTestId("view")).toBeNull());
  });

  it("needs a channel first and reports failures", async () => {
    const api = fakeApi({
      channels: vi.fn(async () => []),
      rules: vi.fn(async () => {
        throw new Error("down");
      }),
    });
    render(<RulesView api={api} />);
    expect(await screen.findByText("rules.needChannel")).toBeInTheDocument();
    expect(ui.toastError).toHaveBeenCalledWith("down");
  });

  it("shows errors from toggle, save and delete", async () => {
    const fail = vi.fn(async () => {
      throw new Error("refused");
    });
    const api = fakeApi({ updateRule: fail, deleteRule: fail });
    render(<RulesView api={api} />);
    await screen.findByText("Disk");
    fireEvent.click(screen.getByLabelText("rules.enabled"));
    await waitFor(() => expect(ui.toastError).toHaveBeenCalledWith("refused"));
    fireEvent.click(screen.getByText("Disk"));
    fireEvent.click(
      within(screen.getByTestId("view")).getByText("footer-save"),
    );
    await waitFor(() => expect(ui.toastError).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByLabelText("actions.delete"));
    await waitFor(() => expect(ui.toastError).toHaveBeenCalledTimes(3));
  });
});
