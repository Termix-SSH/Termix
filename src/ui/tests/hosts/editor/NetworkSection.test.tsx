import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import {
  NetworkSection,
  SshSessionFields,
  StatusCheckFields,
} from "@/hosts/editor/sections/NetworkSection";
import { createHostEditorForm } from "@/hosts/editor/host-form-data";
import type { HostFormState } from "@/hosts/editor/use-host-form";
import type { Host } from "@/types/ui-types";

const translation = vi.hoisted(() => ({
  t: (key: string) => key,
  i18n: { language: "en" },
}));
const env = vi.hoisted(() => ({ electron: false }));

vi.mock("react-i18next", () => ({ useTranslation: () => translation }));
vi.mock("@/lib/electron", () => ({ isElectron: () => env.electron }));
vi.mock("@/registry/host-protocols", () => ({
  useHostProtocols: () => [
    { id: "x", connectionOriginNoteKey: "note.x" },
    { id: "y" },
  ],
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

const hosts = [
  { id: 1, name: "self", ip: "10.0.0.1", enableSsh: true, syncId: "s1" },
  { id: 2, name: "", ip: "10.0.0.2" },
  { id: 3, name: "bastion", ip: "10.0.0.3", enableSsh: true, syncId: "s3" },
] as unknown as Host[];

function Harness({
  initial = {},
  protocols = { enableSsh: true },
  part = "network",
}: {
  initial?: Partial<Form>;
  protocols?: Record<string, boolean>;
  part?: "network" | "session" | "status";
}) {
  const [form, setForm] = useState<Form>({
    ...createHostEditorForm(null),
    ...initial,
  });
  latest = form;
  const state = {
    form,
    setForm,
    setField: (key: string, value: unknown) =>
      setForm((before) => ({ ...before, [key]: value })),
    updateForm: (make: (form: Form) => Partial<Form>) =>
      setForm((before) => ({ ...before, ...make(before) })),
    protocols,
    defaultsMode: false,
  } as unknown as HostFormState;
  if (part === "session") return <SshSessionFields state={state} />;
  if (part === "status") return <StatusCheckFields state={state} />;
  return <NetworkSection state={state} host={hosts[0]} hosts={hosts} />;
}

beforeEach(() => {
  env.electron = false;
});

function input(label: string, index = 0) {
  return screen.getAllByLabelText(label)[index] as HTMLInputElement;
}

describe("NetworkSection", () => {
  it("fills a single proxy and shows the path", () => {
    render(
      <Harness
        initial={{ ip: "target.lan", jumpHosts: [{ hostId: 3 }] as never }}
      />,
    );
    fireEvent.click(screen.getByLabelText("hosts.useSocks5Proxy"));
    expect(latest.useSocks5).toBe(true);
    fireEvent.change(screen.getByPlaceholderText("proxy.example.com"), {
      target: { value: "proxy.lan" },
    });
    fireEvent.change(screen.getByPlaceholderText("1080"), {
      target: { value: "1081" },
    });
    fireEvent.change(input("hosts.proxyUsername"), {
      target: { value: "me" },
    });
    fireEvent.change(input("hosts.proxyPassword"), {
      target: { value: "pw" },
    });
    expect(latest).toMatchObject({
      socks5Host: "proxy.lan",
      socks5Username: "me",
      socks5Password: "pw",
    });
    expect(
      screen.getByText(/hosts\.you > proxy\.lan:1081 > bastion > target\.lan/),
    ).toBeTruthy();
  });

  it("builds a proxy chain", () => {
    render(<Harness initial={{ useSocks5: true }} />);
    fireEvent.change(screen.getByLabelText("hostEditor.proxyKind"), {
      target: { value: "chain" },
    });
    fireEvent.click(screen.getByText("hosts.addProxyNode"));
    fireEvent.change(input("hosts.proxyHost"), {
      target: { value: "hop1" },
    });
    fireEvent.change(input("hosts.proxyPort"), { target: { value: "9050" } });
    fireEvent.change(screen.getByLabelText("hosts.proxyType"), {
      target: { value: "http" },
    });
    fireEvent.change(input("hosts.proxyUsername"), {
      target: { value: "u" },
    });
    fireEvent.change(input("hosts.proxyPassword"), {
      target: { value: "p" },
    });
    expect(latest.socks5ProxyChain[0]).toMatchObject({
      host: "hop1",
      type: "http",
      username: "u",
      password: "p",
    });
    expect(screen.getByText(/hosts\.you > hop1:/)).toBeTruthy();
  });

  it("edits knocks, keepalive, ip family and legacy algorithms", () => {
    render(<Harness />);
    fireEvent.click(screen.getByText("hosts.addKnockBtn"));
    expect(latest.portKnockSequence.length).toBe(1);
    fireEvent.change(input("hosts.knockPort"), { target: { value: "7000" } });
    fireEvent.change(screen.getByLabelText("hosts.protocol"), {
      target: { value: "udp" },
    });
    fireEvent.change(input("hosts.delayAfterMs"), {
      target: { value: "250" },
    });
    expect(latest.portKnockSequence[0]).toMatchObject({ protocol: "udp" });

    fireEvent.change(input("hosts.keepaliveIntervalLabel"), {
      target: { value: "15" },
    });
    fireEvent.change(input("hosts.maxKeepaliveMisses"), {
      target: { value: "4" },
    });
    fireEvent.change(screen.getByLabelText("manage.ipFamilyLabel"), {
      target: { value: "ipv6" },
    });
    const legacy = latest.allowLegacyAlgorithms;
    fireEvent.click(screen.getByLabelText("hosts.allowLegacyAlgorithmsLabel"));
    expect(latest.ipFamily).toBe("ipv6");
    expect(latest.allowLegacyAlgorithms).toBe(!legacy);
  });

  it("notes that an older host's key is used without asking", () => {
    render(
      <Harness
        part="session"
        initial={{ agentForwarding: true, agentAsk: null }}
      />,
    );
    expect(screen.getByText("hosts.agentAskOffNote")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("hosts.agentAskLabel"));
    expect(latest.agentAsk).toBe(true);
    expect(screen.queryByText("hosts.agentAskOffNote")).toBeNull();
  });

  it("edits agent forwarding and env vars", () => {
    render(<Harness part="session" />);
    fireEvent.click(screen.getByLabelText("hosts.sshAgentForwardingLabel"));
    expect(latest.agentForwarding).toBe(true);
    expect(latest.agentAsk).toBe(true);
    expect(screen.getByLabelText("hosts.agentAskLabel")).toBeTruthy();

    fireEvent.click(screen.getByText("hosts.addVariableBtn"));
    fireEvent.change(input("hostEditor.variableName"), {
      target: { value: "LANG" },
    });
    fireEvent.change(input("hostEditor.variableValue"), {
      target: { value: "C" },
    });
    expect(latest.environmentVariables[0]).toMatchObject({
      key: "LANG",
      value: "C",
    });
  });

  it("sets the status check interval", () => {
    render(<Harness part="status" initial={{ statusCheckEnabled: false }} />);
    fireEvent.click(screen.getByLabelText("hosts.enableStatusChecks"));
    expect(latest.statusCheckEnabled).toBe(true);
    const global = screen.getByLabelText("hosts.useGlobalInterval");
    if (latest.statusCheckInterval === null) fireEvent.click(global);
    expect(latest.statusCheckInterval).toBe(60);
    fireEvent.change(input("hosts.checkIntervalS"), {
      target: { value: "120" },
    });
    expect(latest.statusCheckInterval).toBe(120);
    fireEvent.click(screen.getByLabelText("hosts.useGlobalInterval"));
    expect(latest.statusCheckInterval).toBeNull();
  });

  it("picks where desktop connections start on the desktop app", () => {
    env.electron = true;
    render(<Harness />);
    fireEvent.change(screen.getByLabelText("hostTools.connectFromDesktop"), {
      target: { value: "local" },
    });
    expect(latest.connectionOrigin).toBe("local");
    fireEvent.change(screen.getByLabelText("hostTools.connectFromDesktop"), {
      target: { value: "" },
    });
    expect(latest.connectionOrigin ?? null).toBeNull();
  });

  it("hides ssh only rows for other protocols", () => {
    render(<Harness protocols={{ enableSsh: false, enableRdp: true }} />);
    expect(screen.queryByLabelText("hosts.keepaliveIntervalLabel")).toBeNull();
  });
});

describe("waking the host", () => {
  const KEY = "features.wake-on-lan.settings.host";
  const saved = () => latest.pluginSettings?.["wake-on-lan"];

  it("asks for the MAC address first, then the rest", () => {
    render(<Harness />);
    expect(screen.queryByLabelText(`${KEY}.wakeThrough.label`)).toBeNull();
    fireEvent.change(input(`${KEY}.macAddress.label`), {
      target: { value: "01:23" },
    });
    expect(screen.getByText("features.wake-on-lan.form.badMac")).toBeTruthy();
    fireEvent.change(input(`${KEY}.macAddress.label`), {
      target: { value: "01:23:45:67:89:ab" },
    });
    expect(screen.queryByText("features.wake-on-lan.form.badMac")).toBeNull();
    fireEvent.change(input(`${KEY}.broadcastAddress.label`), {
      target: { value: "10.0.0.255" },
    });
    // Only other hosts with SSH can send it.
    const through = input(`${KEY}.wakeThrough.label`);
    expect(
      [...through.querySelectorAll("option")].map((o) => o.textContent),
    ).toEqual(["features.wake-on-lan.form.server", "bastion"]);
    fireEvent.change(through, { target: { value: "s3" } });
    fireEvent.click(input(`${KEY}.wakeOnConnect.label`));
    expect(saved()).toEqual({
      macAddress: "01:23:45:67:89:ab",
      broadcastAddress: "10.0.0.255",
      wakeThrough: "s3",
      wakeOnConnect: true,
    });
  });

  it("keeps a saved host the user can't see", () => {
    render(
      <Harness
        initial={{
          pluginSettings: {
            "wake-on-lan": { macAddress: "0123456789ab", wakeThrough: "gone" },
          },
        }}
      />,
    );
    expect(input(`${KEY}.wakeThrough.label`).value).toBe("gone");
    expect(screen.getByText("features.wake-on-lan.form.goneHost")).toBeTruthy();
  });
});
