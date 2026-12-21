import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  waitFor,
} from "@testing-library/react";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
const copy = vi.hoisted(() => ({ ok: true, text: "" }));
vi.mock("@/lib/clipboard", () => ({
  copyToClipboard: async (text: string) => {
    copy.text = text;
    return copy.ok;
  },
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

import { ConnectionLog } from "../../../components/connection/ConnectionLog";
import type { LogEntry } from "@/types/connection-log";

const logs: LogEntry[] = [
  {
    id: "1",
    timestamp: new Date(2026, 0, 1, 9, 5, 7),
    type: "info",
    stage: "dns",
    message: "Resolving web-1",
  },
  {
    id: "2",
    timestamp: new Date(2026, 0, 1, 9, 5, 8),
    type: "error",
    stage: "tcp",
    message: "Connection refused",
    details: { port: 2222 },
  },
];

beforeEach(() => {
  copy.ok = true;
  toast.success.mockClear();
  toast.error.mockClear();
});
afterEach(cleanup);

describe("ConnectionLog", () => {
  it("lets keyboard users focus and scroll the log", () => {
    render(<ConnectionLog logs={logs} />);
    const log = screen.getByRole("log", { name: "connection.logTitle" });
    expect(log.getAttribute("tabindex")).toBe("0");
    expect(log.textContent).toContain("Resolving web-1");
    expect(log.textContent).toContain('{"port":2222}');
  });

  it("says it waits while connecting and nothing came yet", () => {
    const { rerender } = render(<ConnectionLog logs={[]} waiting />);
    expect(screen.getByText("connection.logWaiting")).toBeTruthy();
    expect(screen.queryByText("connection.copyLog")).toBeNull();
    rerender(<ConnectionLog logs={[]} />);
    expect(screen.getByText("connection.logEmpty")).toBeTruthy();
  });

  it("copies the whole log as text", async () => {
    render(<ConnectionLog logs={logs} />);
    fireEvent.click(screen.getByText("connection.copyLog"));
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("connection.logCopied"),
    );
    expect(copy.text.split("\n")).toHaveLength(2);
    expect(copy.text).toContain("[error] Connection refused");
  });

  it("says when the copy failed", async () => {
    copy.ok = false;
    render(<ConnectionLog logs={logs} />);
    fireEvent.click(screen.getByText("connection.copyLog"));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("connection.logCopyFailed"),
    );
  });
});
