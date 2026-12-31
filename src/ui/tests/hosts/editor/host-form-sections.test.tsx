import { useState } from "react";
import { HostDefaultsContext } from "@/contexts/host-defaults";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { WhereSection } from "@/hosts/editor/sections/WhereSection";
import {
  ExtrasSection,
  JumpHostsField,
} from "@/hosts/editor/sections/ExtrasSection";
import { ToolsSection } from "@/hosts/editor/tool-switches";
import { type ToolSwitch, toolOn } from "@/hosts/editor/use-tool-switches";
import { createHostEditorForm } from "@/hosts/editor/host-form-data";
import type { HostFormState } from "@/hosts/editor/use-host-form";
import type { Host } from "@/types/ui-types";

const translation = vi.hoisted(() => ({
  t: (key: string) => key,
  i18n: { language: "en" },
}));

vi.mock("react-i18next", () => ({ useTranslation: () => translation }));
vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => {
    throw new Error("No plugin scope in the core host editor");
  },
}));
vi.mock("@/api/credentials-api", () => ({
  getSSHFolders: () => Promise.resolve([]),
}));
vi.mock("@/api/host-tags-api", () => ({
  getHostTags: () => Promise.resolve([]),
}));
vi.mock("@/api/linked-server", () => ({ useDesktopLinked: () => false }));
vi.mock("@/registry/host-protocols", () => ({
  useHostProtocols: () => [
    { settingKey: "enableRdp", titleKey: "RDP" },
    { settingKey: "enableVnc", titleKey: "VNC" },
  ],
}));
vi.mock("@/settings/use-plugin-host-sections", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  usePluginHostSections: () => [],
}));
vi.mock("@/hosts/editor/fields", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  Choice: (props: {
    label: string;
    value: string;
    onChange: (value: string) => void;
    options: { value: string; label: string }[];
  }) => (
    <select
      aria-label={props.label}
      value={props.value}
      onChange={(event) => props.onChange(event.target.value)}
    >
      {props.options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  ),
}));

type Form = ReturnType<typeof createHostEditorForm>;
let latest: Form;
let protocolsNow: Record<string, boolean>;

const hosts = [
  { id: 1, name: "self", ip: "10.0.0.1" },
  { id: 2, name: "", ip: "10.0.0.2" },
  { id: 3, name: "bastion", ip: "10.0.0.3" },
] as unknown as Host[];

function useFormState(
  initial: Partial<Form>,
  protocols: Record<string, boolean>,
) {
  const [form, setForm] = useState<Form>({
    ...createHostEditorForm(null),
    ...initial,
  });
  const [types, setTypes] = useState(protocols);
  latest = form;
  protocolsNow = types;
  return {
    form,
    setForm,
    setField: (key: string, value: unknown) =>
      setForm((before) => ({ ...before, [key]: value })),
    updateForm: (change: (current: Form) => Partial<Form>) =>
      setForm((before) => ({ ...before, ...change(before) })),
    setProtocol: (key: string, on: boolean) =>
      setTypes((before) => ({ ...before, [key]: on })),
    protocols: types,
    errors: {} as Record<string, string>,
    defaultsMode: false,
  } as unknown as HostFormState;
}

function Where({
  initial = {},
  protocols = { enableSsh: true },
  host = null,
}: {
  initial?: Partial<Form>;
  protocols?: Record<string, boolean>;
  host?: Host | null;
}) {
  const state = useFormState(initial, protocols);
  return (
    <WhereSection state={state} hosts={hosts} host={host} showErrors={false} />
  );
}

function Extras({
  host = hosts[0],
  protocols = { enableSsh: true },
}: {
  host?: Host | null;
  protocols?: Record<string, boolean>;
}) {
  const state = useFormState({}, protocols);
  return (
    <ExtrasSection state={state} hosts={hosts} host={host} onShare={() => {}} />
  );
}

function Jump() {
  const state = useFormState({}, { enableSsh: true });
  return <JumpHostsField state={state} hosts={hosts} host={hosts[0]} />;
}

const tools: ToolSwitch[] = [
  {
    pluginId: "ssh-terminal",
    key: "enabled",
    label: "Terminal",
    defaultOn: true,
  },
  { pluginId: "docker", key: "enabled", label: "Docker", defaultOn: false },
];

function Tools() {
  const state = useFormState({}, { enableSsh: true });
  return <ToolsSection state={state} tools={tools} />;
}

beforeEach(() => {
  latest = createHostEditorForm(null);
});

describe("WhereSection", () => {
  it("opens the folder and parent host pickers without a plugin scope", () => {
    render(<Where />);
    expect(
      screen.getByRole("button", { name: "hosts.folderPickerPlaceholder" }),
    ).toBeTruthy();
    fireEvent.click(screen.getByText("hosts.useParentHostInstead"));
    expect(
      screen.getByRole("button", { name: "hosts.parentHostPickerPlaceholder" }),
    ).toBeTruthy();
  });

  it("fills address, port and user from a pasted ssh command", () => {
    render(<Where />);
    fireEvent.change(screen.getByLabelText("hostEditor.sshCommand"), {
      target: { value: "ssh deploy@web.example.com -p 2222" },
    });
    expect(latest.ip).toBe("web.example.com");
    expect(String(latest.sshPort)).toBe("2222");
    expect(latest.username).toBe("deploy");
    expect(screen.queryByText("hostEditor.sshCommandBad")).toBeNull();
  });

  it("says so under the field when the paste is not an ssh command", () => {
    render(<Where />);
    fireEvent.change(screen.getByLabelText("hostEditor.sshCommand"), {
      target: { value: "not a command at all" },
    });
    expect(screen.getByText("hostEditor.sshCommandBad")).toBeTruthy();
  });

  it("turns SSH on when a command is pasted on a host without it", () => {
    render(<Where protocols={{ enableSsh: false, enableRdp: true }} />);
    fireEvent.change(screen.getByLabelText("hostEditor.sshCommand"), {
      target: { value: "root@10.1.1.1" },
    });
    expect(protocolsNow.enableSsh).toBe(true);
  });

  it("saves the address and name as typed", () => {
    render(<Where />);
    fireEvent.change(screen.getByLabelText("hostEditor.address"), {
      target: { value: "10.0.0.9" },
    });
    fireEvent.change(screen.getByLabelText("hostEditor.name"), {
      target: { value: "web" },
    });
    expect(latest.ip).toBe("10.0.0.9");
    expect(latest.name).toBe("web");
  });

  it("lets host:port be typed, and splits it on leaving the box", () => {
    render(<Where />);
    const address = screen.getByLabelText("hostEditor.address");
    for (const value of ["box", "box:2", "box:22", "box:222"])
      fireEvent.change(address, { target: { value } });
    expect(latest.ip).toBe("box:222");
    fireEvent.blur(address);
    expect(latest.ip).toBe("box");
    expect(String(latest.sshPort)).toBe("222");
  });

  it("splits an address pasted with a port and user at once", () => {
    render(<Where />);
    const address = screen.getByLabelText("hostEditor.address");
    fireEvent.paste(address);
    fireEvent.change(address, { target: { value: "pi@box:2022" } });
    expect(latest.ip).toBe("box");
    expect(String(latest.sshPort)).toBe("2022");
    expect(latest.username).toBe("pi");
  });

  it("hides the paste row when editing a saved host", () => {
    render(<Where host={hosts[1]} />);
    expect(screen.queryByLabelText("hostEditor.sshCommand")).toBeNull();
    expect(screen.getByLabelText("hostEditor.address")).toBeTruthy();
  });

  it("shows the SSH port only when SSH is on", () => {
    const { unmount } = render(<Where />);
    expect(screen.getByText("hostEditor.port")).toBeTruthy();
    unmount();
    render(<Where protocols={{ enableSsh: false, enableRdp: true }} />);
    expect(screen.queryByText("hostEditor.port")).toBeNull();
  });
});

describe("JumpHostsField", () => {
  it("picks a jump host from the other hosts and clears it again", () => {
    render(<Jump />);
    const select = screen.getByLabelText("hostEditor.jumpNumber");
    expect(
      [...(select as HTMLSelectElement).options].map((o) => o.textContent),
    ).toEqual(["hostEditor.goThroughNothing", "10.0.0.2", "bastion"]);
    fireEvent.change(select, { target: { value: "3" } });
    expect(latest.jumpHosts).toEqual([{ hostId: "3" }]);
    fireEvent.change(select, { target: { value: "" } });
    expect(latest.jumpHosts).toEqual([]);
  });

  it("adds and removes a second hop", () => {
    render(<Jump />);
    fireEvent.change(screen.getByLabelText("hostEditor.jumpNumber"), {
      target: { value: "2" },
    });
    fireEvent.click(screen.getByText("hostEditor.addHop"));
    expect(latest.jumpHosts).toEqual([{ hostId: "2" }, { hostId: "" }]);
    expect(screen.getByText("hostEditor.goThroughOrder")).toBeTruthy();
    fireEvent.click(screen.getAllByLabelText("common.remove")[1]);
    expect(latest.jumpHosts).toEqual([{ hostId: "2" }]);
  });
});

describe("ExtrasSection", () => {
  it("saves notes and the pin switch", () => {
    render(<Extras />);
    fireEvent.change(screen.getByLabelText("hostEditor.notes"), {
      target: { value: "rack 4" },
    });
    expect(latest.notes).toBe("rack 4");
    fireEvent.click(
      screen.getByRole("switch", { name: "hostEditor.pinToTop" }),
    );
    expect(latest.pin).toBe(true);
  });

  it("marks the host as one to be careful with", () => {
    render(<Extras />);
    fireEvent.click(screen.getByRole("switch", { name: "careful.setting" }));
    expect(latest.careful).toBe(true);
  });

  it.each(["enableSsh", "enableRdp", "enableVnc", "enableTelnet"])(
    "shows the jump hosts with only %s on",
    (type) => {
      render(<Extras protocols={{ [type]: true }} />);
      expect(screen.getByLabelText("hostEditor.jumpNumber")).toBeTruthy();
    },
  );

  it("has no jump hosts when nothing can use them", () => {
    render(<Extras protocols={{ enableSsh: false }} />);
    expect(screen.queryByLabelText("hostEditor.jumpNumber")).toBeNull();
  });

  it("still offers the mark on a level that cannot set jump hosts", () => {
    const state = {
      form: { jumpHosts: [], careful: false },
      protocols: {},
      defaultsMode: true,
      defaults: {
        mode: "defaults",
        isAvailable: (key: string) => key === "core.careful",
        isOwn: () => false,
        source: () => undefined,
      },
    } as unknown as HostFormState;
    render(
      <HostDefaultsContext.Provider value={state.defaults}>
        <ExtrasSection state={state} hosts={hosts} host={null} />
      </HostDefaultsContext.Provider>,
    );
    expect(screen.getAllByRole("switch")).toHaveLength(1);
  });

  it("offers sharing only when a share action is given", () => {
    render(<Extras />);
    expect(screen.getByText("hostEditor.shareHost")).toBeTruthy();
  });
});

describe("ToolsSection", () => {
  it("shows each tool on or off from its default", () => {
    render(<Tools />);
    const boxes = screen.getAllByRole("checkbox");
    expect(boxes[0].getAttribute("aria-checked")).toBe("true");
    expect(boxes[1].getAttribute("aria-checked")).toBe("false");
  });

  it("writes the switch into the feature's host settings", () => {
    render(<Tools />);
    fireEvent.click(screen.getAllByRole("checkbox")[1]);
    expect(latest.pluginSettings?.docker?.enabled).toBe(true);
    fireEvent.click(screen.getAllByRole("checkbox")[0]);
    expect(latest.pluginSettings?.["ssh-terminal"]?.enabled).toBe(false);
  });

  it("reads a saved value over the default", () => {
    const state = {
      form: { pluginSettings: { docker: { enabled: true } } },
    } as unknown as HostFormState;
    expect(toolOn(state, tools[1])).toBe(true);
    expect(toolOn(state, tools[0])).toBe(true);
  });
});
