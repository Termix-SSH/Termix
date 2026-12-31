import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  electron: false,
  openTab: vi.fn(),
  list: vi.fn(),
}));
vi.mock("@/lib/electron", () => ({ isElectron: () => mocks.electron }));
vi.mock("@/app-api", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
  useTabs: () => ({ openSingletonTab: mocks.openTab }),
}));
vi.mock("@/features/serial/desktop-serial", () => ({
  listDesktopPorts: mocks.list,
  desktopSerialDevice: (path: string) => ({ name: path, open: vi.fn() }),
}));

import { SerialForm } from "@/features/serial/SerialForm";
import { remember } from "@/features/serial/settings";
import { fakeWebPort, stubWebSerial, unstubWebSerial } from "./web-serial-fake";

const mount = () => render(<SerialForm protocolRow={<p>protocol row</p>} />);
const connect = () =>
  screen.getByRole<HTMLButtonElement>("button", { name: "connect" });

async function choose(label: string, option: string) {
  const user = userEvent.setup();
  await user.click(screen.getByRole("combobox", { name: label }));
  await user.click(await screen.findByRole("option", { name: option }));
}

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  mocks.electron = false;
});
afterEach(() => {
  cleanup();
  unstubWebSerial();
  vi.unstubAllGlobals();
});

describe("serial in a browser", () => {
  it("says which browsers work when this one does not", () => {
    vi.stubGlobal("isSecureContext", true);
    mount();
    expect(screen.getByText("protocol row")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toBe("problem.unsupported");
    expect(connect().disabled).toBe(true);
    expect(screen.queryByText("speed")).toBeNull();
  });

  it("says HTTPS is the reason on a plain HTTP page", () => {
    vi.stubGlobal("isSecureContext", false);
    mount();
    expect(screen.getByRole("alert").textContent).toBe("problem.insecure");
  });

  it("asks the browser for a port and opens a tab with 9600 8N1", async () => {
    const serial = stubWebSerial();
    serial.requestPort.mockResolvedValue(fakeWebPort());
    mount();
    expect(screen.getByText("pickerHint")).toBeTruthy();
    fireEvent.click(connect());
    await waitFor(() => expect(mocks.openTab).toHaveBeenCalledTimes(1));
    const [type, options] = mocks.openTab.mock.calls[0];
    expect(type).toBe("serial");
    expect(options.label).toBeUndefined();
    expect(options.data).toMatchObject({
      device: { name: "" },
      line: {
        baudRate: 9600,
        dataBits: 8,
        stopBits: 1,
        parity: "none",
        flowControl: "none",
      },
    });
  });

  it("stays put when the picker is closed and explains a refusal", async () => {
    const serial = stubWebSerial();
    serial.requestPort.mockRejectedValueOnce(
      new DOMException("closed", "NotFoundError"),
    );
    mount();
    fireEvent.click(connect());
    await waitFor(() => expect(serial.requestPort).toHaveBeenCalled());
    expect(screen.queryByRole("alert")).toBeNull();
    serial.requestPort.mockRejectedValueOnce(
      new DOMException("blocked", "SecurityError"),
    );
    fireEvent.click(connect());
    expect((await screen.findByRole("alert")).textContent).toBe(
      "errors.openFailed",
    );
    expect(mocks.openTab).not.toHaveBeenCalled();
  });

  it("takes a custom speed on Enter, but only a real one", async () => {
    const serial = stubWebSerial();
    serial.requestPort.mockResolvedValue(fakeWebPort());
    mount();
    await choose("speed", "customSpeed");
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "fast" } });
    expect(screen.getByRole("alert").textContent).toBe("badSpeed");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(serial.requestPort).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "31250" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() =>
      expect(mocks.openTab.mock.calls[0]?.[1].data.line.baudRate).toBe(31250),
    );
    // Next time the custom speed is there again.
    cleanup();
    mount();
    expect(screen.getByRole<HTMLInputElement>("textbox").value).toBe("31250");
  });

  it("leaves out what a browser cannot do, also from remembered settings", async () => {
    remember({
      line: {
        baudRate: 9600,
        dataBits: 5,
        stopBits: 2,
        parity: "odd",
        flowControl: "software",
      },
    });
    const serial = stubWebSerial();
    serial.requestPort.mockResolvedValue(fakeWebPort());
    mount();
    fireEvent.click(connect());
    await waitFor(() => expect(mocks.openTab).toHaveBeenCalled());
    expect(mocks.openTab.mock.calls[0][1].data.line).toEqual({
      baudRate: 9600,
      dataBits: 8,
      stopBits: 2,
      parity: "odd",
      flowControl: "none",
    });
  });
});

describe("serial in the desktop app", () => {
  beforeEach(() => {
    mocks.electron = true;
    mocks.list.mockResolvedValue([
      { path: "/dev/ttyUSB0", name: "FTDI" },
      { path: "/dev/ttyACM0" },
    ]);
  });

  it("opens the chosen port with the chosen line and remembers both", async () => {
    mount();
    await waitFor(() => expect(connect().disabled).toBe(false));
    await choose("port", "/dev/ttyACM0");
    await choose("speed", "115200");
    await choose("dataBits", "7");
    await choose("stopBits", "2");
    await choose("parity.label", "parity.even");
    await choose("flowControl.label", "flowControl.software");
    fireEvent.click(connect());
    const [, options] = mocks.openTab.mock.calls[0];
    expect(options.label).toBe("ttyACM0");
    expect(options.data).toMatchObject({
      device: { name: "/dev/ttyACM0" },
      line: {
        baudRate: 115200,
        dataBits: 7,
        stopBits: 2,
        parity: "even",
        flowControl: "software",
      },
    });

    cleanup();
    mount();
    await waitFor(() => expect(connect().disabled).toBe(false));
    fireEvent.click(connect());
    expect(mocks.openTab.mock.calls[1][1].data).toMatchObject({
      device: { name: "/dev/ttyACM0" },
      line: { baudRate: 115200, dataBits: 7 },
    });
  });

  it("says when there is no port and finds one after a refresh", async () => {
    mocks.list.mockResolvedValueOnce([]);
    mount();
    expect(await screen.findByText("noPorts")).toBeTruthy();
    expect(connect().disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "refreshPorts" }));
    await waitFor(() => expect(connect().disabled).toBe(false));
  });

  it("shows why there is no list", async () => {
    mocks.list.mockRejectedValueOnce("noBackend");
    mount();
    expect((await screen.findByRole("alert")).textContent).toBe(
      "errors.noBackend",
    );
    expect(connect().disabled).toBe(true);
  });
});
