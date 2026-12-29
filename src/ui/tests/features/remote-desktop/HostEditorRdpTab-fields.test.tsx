import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { RemoteDesktopForm } from "@/features/remote-desktop/remote-form";

const KEPT = vi.hoisted(() => "__kept__");

vi.mock("@/app-api", () => ({
  HOST_PROTOCOL_SECRET_KEPT: KEPT,
  useTranslation: () => ({ t: (key: string) => key }),
}));

import { HostEditorRdpTab } from "@/features/remote-desktop/HostEditorRdpTab";

const base = {
  rdpPort: 3389,
  rdpAutoReconnect: true,
  rdpAutoResize: false,
  security: "any",
  ignoreCert: false,
  guacamoleConfig: {},
  rdpAuthType: "direct",
  rdpCredentialId: "",
  rdpUser: "",
  rdpPassword: KEPT,
  domain: "",
} as unknown as RemoteDesktopForm;

const fields = vi.fn();
const guac = vi.fn();
let latest: RemoteDesktopForm;

function Harness({
  advanced = true,
  credentials,
  config = {},
}: {
  config?: Record<string, unknown>;
  advanced?: boolean;
  credentials?: { id: string; name: string; username: string }[];
}) {
  const [form, setForm] = useState<RemoteDesktopForm>({
    ...base,
    guacamoleConfig: config,
  });
  latest = form;
  return (
    <HostEditorRdpTab
      advanced={advanced}
      form={form}
      credentials={credentials}
      setField={(key, value) => {
        fields(key, value);
        setForm((before) => ({ ...before, [key]: value }));
      }}
      setGuacField={(key, value) => {
        guac(key, value);
        setForm((before) => ({
          ...before,
          guacamoleConfig: { ...before.guacamoleConfig, [key]: value },
        }));
      }}
    />
  );
}

function touchEverything() {
  for (const toggle of screen.queryAllByRole("switch"))
    if (toggle.getAttribute("aria-checked") === "false")
      fireEvent.click(toggle);
  for (const input of document.querySelectorAll("input"))
    fireEvent.change(input, {
      target: { value: input.type === "number" ? "5" : "x" },
    });
  for (const select of document.querySelectorAll("select")) {
    const last = select.options[select.options.length - 1];
    if (last) fireEvent.change(select, { target: { value: last.value } });
  }
}

describe("HostEditorRdpTab fields", () => {
  it("writes every advanced field it shows", () => {
    render(<Harness />);
    touchEverything();
    touchEverything();
    const keys = new Set(guac.mock.calls.map(([key]) => key));
    for (const key of [
      "load-balance-info",
      "kdc-url",
      "color-depth",
      "dpi",
      "graphics",
      "enable-drive",
      "drive-name",
      "client-name",
      "timezone",
      "gateway-hostname",
      "remote-app",
      "normalize-clipboard",
    ])
      expect(keys.has(key), key).toBe(true);
    expect([...keys].filter((key) => key.startsWith("wol-"))).toEqual([]);
    for (const gone of ["enable-touch", "enable-gfx", "enable-audio-input"])
      expect(keys.has(gone), gone).toBe(false);
    expect(latest.rdpPort).toBe(5);
    expect(latest.rdpUser).toBe("x");
    expect(latest.domain).toBe("x");
    expect(fields).toHaveBeenCalledWith("ignoreCert", true);
    expect(fields).toHaveBeenCalledWith("rdpAutoResize", true);
  });

  const soundSelect = () =>
    [...document.querySelectorAll("select")].find((select) =>
      [...select.options].some((option) => option.value === "here"),
    )!;

  it("has three places for the sound and keeps the old setting right", () => {
    render(<Harness />);
    const sound = soundSelect();
    expect([...sound.options].map((option) => option.value)).toEqual([
      "auto",
      "here",
      "server",
      "off",
    ]);
    expect(sound.value).toBe("auto");
    const pick = (value: string) => {
      fireEvent.change(sound, { target: { value } });
      expect(sound.value).toBe(value);
      const config = latest.guacamoleConfig as Record<string, unknown>;
      return [config["disable-audio"], config["server-audio"]];
    };
    expect(pick("server")).toEqual([true, true]);
    expect(pick("off")).toEqual([true, undefined]);
    expect(pick("here")).toEqual([false, undefined]);
    expect(pick("auto")).toEqual([undefined, undefined]);
  });

  it("shows what an old host had", () => {
    render(<Harness config={{ "disable-audio": true }} />);
    expect(soundSelect().value).toBe("off");
  });

  it("has the microphone off until someone turns it on", () => {
    render(<Harness />);
    const microphone = screen.getByRole("switch", {
      name: /hosts\.guac\.microphone/,
    });
    expect(microphone.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(microphone);
    expect(guac).toHaveBeenLastCalledWith("microphone", true);
  });

  it("offers automatic, H.264 and compatible graphics", () => {
    render(<Harness />);
    const graphics = [...document.querySelectorAll("select")].find((select) =>
      [...select.options].some((option) => option.value === "h264"),
    )!;
    expect([...graphics.options].map((option) => option.value)).toEqual([
      "auto",
      "h264",
      "compatible",
    ]);
    expect(graphics.value).toBe("auto");
  });

  it("asks for the VM only with VMConnect", () => {
    render(<Harness />);
    expect(screen.queryByText("hosts.guac.vmId")).toBeNull();
    fireEvent.change(
      screen.getAllByRole("combobox")[0].ownerDocument.querySelector("select")!,
      {
        target: { value: "vmconnect" },
      },
    );
    expect(latest.security).toBe("vmconnect");
    expect(screen.getByText("hosts.guac.vmId")).toBeTruthy();
  });

  it("keeps a saved password until a new one is typed", () => {
    render(<Harness advanced={false} />);
    const password = document.querySelector(
      "input[type=password]",
    ) as HTMLInputElement;
    expect(password.value).toBe("");
    expect(password.placeholder).toBe("hosts.guac.passwordSaved");
    fireEvent.change(password, { target: { value: "new" } });
    expect(latest.rdpPassword).toBe("new");
    expect(screen.queryByText("hosts.guac.security")).toBeNull();
  });

  it("picks a stored credential or no login", () => {
    render(
      <Harness
        advanced={false}
        credentials={[
          { id: "c1", name: "Admin", username: "administrator" },
          { id: "c2", name: "Bare", username: "" },
        ]}
      />,
    );
    fireEvent.click(screen.getByText("hosts.guac.authTypeCredential"));
    expect(latest.rdpAuthType).toBe("credential");
    expect(screen.getByText("Admin (administrator)")).toBeTruthy();
    expect(screen.getByText("Bare")).toBeTruthy();
    fireEvent.change(document.querySelector("select")!, {
      target: { value: "c2" },
    });
    expect(latest.rdpCredentialId).toBe("c2");
    fireEvent.click(screen.getByText("hosts.guac.authTypeNone"));
    expect(screen.getByText("hosts.guac.authTypeNoneDesc")).toBeTruthy();
  });

  it("offers no stored credentials when there are none", () => {
    render(<Harness advanced={false} credentials={[]} />);
    expect(screen.queryByText("hosts.guac.authTypeCredential")).toBeNull();
  });
});
