import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  toast: vi.fn(),
  failed: vi.fn(),
  reset: vi.fn(),
}));
vi.mock("sonner", () => ({
  toast: { error: m.toast, success: vi.fn(), warning: vi.fn() },
}));
vi.mock("@/api/plugin-transport", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  pluginWsUrl: async () => ({ url: "ws://x/console", protocols: [] }),
}));
vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => ({ t: (key: string) => key }),
  useConnectionRetry: () => ({
    status: "idle",
    reset: m.reset,
    markFailed: m.failed,
    markConnected: vi.fn(),
  }),
}));

import { ConsoleTerminal } from "@/features/docker/components/ConsoleTerminal";

class Socket {
  static OPEN = 1;
  static last: Socket | undefined;
  readyState = 1;
  send = vi.fn();
  close = vi.fn();
  onmessage?: (event: { data: string }) => void;
  onclose?: () => void;
  constructor() {
    Socket.last = this;
  }
  says(message: object) {
    act(() => this.onmessage?.({ data: JSON.stringify(message) }));
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  Socket.last = undefined;
  vi.stubGlobal("WebSocket", Socket);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function open() {
  render(
    <ConsoleTerminal
      containerId="3f2a91c4b7e1"
      containerName="app"
      containerState="running"
      hostConfig={{ id: 1, name: "web", ip: "10.0.0.5", port: 22 }}
    />,
  );
  fireEvent.click(screen.getByText("docker.connect"));
  await waitFor(() => expect(Socket.last).toBeTruthy());
  return Socket.last!;
}

it("shows that a container's console is recorded", async () => {
  const socket = await open();
  const mark = "features.session-recording.live.on";
  socket.says({ type: "recording", active: true, required: false });
  expect(screen.queryByText(mark)).toBeNull();
  socket.says({ type: "connected" });
  expect(screen.getByText(mark)).toBeTruthy();
});

it("records on the press of a button, while connected", async () => {
  const socket = await open();
  const button = (word: string) =>
    screen.queryByRole("button", {
      name: `features.session-recording.live.${word}`,
    });
  expect(button("start")).toBeNull();
  socket.says({ type: "connected" });
  fireEvent.click(button("start")!);
  expect(JSON.parse(socket.send.mock.lastCall![0])).toEqual({
    type: "set_recording",
    data: { on: true },
  });
  socket.says({ type: "recording", active: true, required: false });
  fireEvent.click(button("stop")!);
  expect(JSON.parse(socket.send.mock.lastCall![0]).data.on).toBe(false);
});

it("says why it may not open and does not try again", async () => {
  const socket = await open();
  m.reset.mockClear();
  socket.says({ type: "error", code: "RECORDING_REQUIRED", message: "no" });
  expect(m.toast).toHaveBeenCalledWith(
    "features.session-recording.live.refused",
  );
  expect(m.reset).toHaveBeenCalled();
  expect(m.failed).not.toHaveBeenCalled();
  socket.says({ type: "error", message: "gone" });
  expect(m.failed).toHaveBeenCalled();
});

it("stays connected when the socket it replaced closes late", async () => {
  const first = await open();
  first.says({ type: "error", message: "gone" });
  fireEvent.click(screen.getByText("docker.connect"));
  await waitFor(() => expect(Socket.last).not.toBe(first));
  Socket.last!.says({ type: "connected" });
  act(() => first.onclose?.());
  expect(screen.getByText("docker.disconnect")).toBeTruthy();
});
