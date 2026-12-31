import { describe, it, expect, vi, afterEach } from "vitest";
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

import { ConnectionScreen } from "../../../components/connection/ConnectionScreen";
import { ConnectionLogProvider } from "@/components/connection/ConnectionLogContext";
import { useConnectionLog } from "@/components/connection/use-connection-log";
import { SurfaceScope } from "../../../components/surface/surface-scope";
import { useEffect } from "react";
import type { LogEntry } from "@/types/connection-log";

afterEach(cleanup);

type Line = Omit<LogEntry, "id" | "timestamp">;

function Seed({ lines }: { lines: Line[] }) {
  const { addLog } = useConnectionLog();
  useEffect(() => {
    for (const line of lines) addLog(line);
  }, [addLog, lines]);
  return null;
}

function withLog(lines: Line[], node: React.ReactNode) {
  return (
    <ConnectionLogProvider>
      <Seed lines={lines} />
      {node}
    </ConnectionLogProvider>
  );
}

const card = () =>
  document.querySelector<HTMLElement>("[data-slot=connection-screen]");

describe("ConnectionScreen", () => {
  // Loading and host-not-found screens render before the provider is mounted,
  // which used to throw and take down the whole RDP/VNC/Telnet tab.
  it("renders without a ConnectionLogProvider", async () => {
    expect(() =>
      render(<ConnectionScreen status="connecting" message="common.loading" />),
    ).not.toThrow();
    const status = card()!;
    expect(status.getAttribute("data-status")).toBe("connecting");
  });

  it("waits a moment before showing the card, so quick connects never flash", async () => {
    render(<ConnectionScreen status="connecting" host="web-1" />);
    const status = card()!;
    expect(screen.queryByText("web-1")).toBeNull();
    await waitFor(() => expect(screen.getByText("web-1")).toBeTruthy());
    expect(status.querySelector("[data-slot=spinner]")).toBeTruthy();
  });

  it("shows the host, its address and the stage from the log", async () => {
    render(
      withLog(
        [
          { type: "info", stage: "dns", message: "Resolving" },
          { type: "info", stage: "tcp", message: "Opening a socket" },
          { type: "info", stage: "auth", message: "Trying password" },
        ],
        <ConnectionScreen
          status="connecting"
          host="web-1"
          detail="root@10.0.0.5:22"
        />,
      ),
    );
    await waitFor(() => expect(screen.getByText("web-1")).toBeTruthy());
    expect(screen.getByText("root@10.0.0.5:22")).toBeTruthy();
    expect(screen.getByText("connection.stage.signingIn")).toBeTruthy();
    expect(screen.queryByText("connection.retry")).toBeNull();
  });

  it("offers Retry, Edit host and the reason once a connect fails", () => {
    const retry = vi.fn();
    const edit = vi.fn();
    render(
      <ConnectionScreen
        status="error"
        host="web-1"
        errorDetail="Failed to connect to SSH: connect ECONNREFUSED 10.0.0.5:2222"
        onManualRetry={retry}
        onEditHost={edit}
      />,
    );
    expect(screen.getByText("connection.failed")).toBeTruthy();
    expect(screen.getByText("connection.reason.refused")).toBeTruthy();
    fireEvent.click(screen.getByText("connection.retry"));
    expect(retry).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText("connection.editHost"));
    expect(edit).toHaveBeenCalledTimes(1);
  });

  it("opens the log on its own after a failure", () => {
    render(
      withLog(
        [{ type: "error", stage: "tcp", message: "Connection refused" }],
        <ConnectionScreen status="error" host="web-1" />,
      ),
    );
    const block = document.querySelector("[data-slot=advanced-block]");
    expect(block?.hasAttribute("open")).toBe(true);
    expect(screen.getByRole("log").textContent).toContain("Connection refused");
    expect(screen.getByText("connection.copyLog")).toBeTruthy();
  });

  it("keeps the log closed while connecting until the user opens it", async () => {
    render(
      withLog(
        [{ type: "info", stage: "dns", message: "Resolving" }],
        <ConnectionScreen status="connecting" host="web-1" />,
      ),
    );
    await waitFor(() => expect(screen.getByText("web-1")).toBeTruthy());
    const block = document.querySelector("[data-slot=advanced-block]")!;
    expect(block.hasAttribute("open")).toBe(false);
    fireEvent.click(screen.getByText("connection.logTitle"));
    expect(block.hasAttribute("open")).toBe(true);
  });

  it("lets the user skip the wait while it retries on its own", () => {
    const retry = vi.fn();
    render(
      <ConnectionScreen
        status="error"
        attempt={2}
        maxAttempts={8}
        nextRetryInMs={4000}
        onManualRetry={retry}
      />,
    );
    expect(
      screen.getByText("connection.failedRetrying", {
        ignore: "[role=status]",
      }),
    ).toBeTruthy();
    expect(screen.getByText("connection.retryingIn")).toBeTruthy();
    fireEvent.click(screen.getByText("connection.retryNow"));
    expect(retry).toHaveBeenCalled();
  });

  it("says the connection was lost when it dropped", () => {
    render(
      <ConnectionScreen
        status="disconnected"
        host="web-1"
        disconnectedMessage="connection.lost"
        onManualRetry={() => {}}
      />,
    );
    expect(screen.getByText("connection.lost")).toBeTruthy();
    expect(screen.getByText("connection.reconnect")).toBeTruthy();
    expect(card()!.getAttribute("data-status")).toBe("disconnected");
  });

  it("uses the same headline when retries run out", () => {
    render(<ConnectionScreen status="disconnected" message="common.loading" />);
    expect(screen.getByText("connection.failed")).toBeTruthy();
  });

  it("shows an unavailable state with its hint, action and retry", () => {
    render(
      <ConnectionScreen
        status="connected"
        unavailable={{
          title: "docker.notEnabled",
          hint: "docker.notEnabledHint",
          action: <button>open editor</button>,
        }}
        onManualRetry={() => {}}
      />,
    );
    expect(card()!.getAttribute("data-status")).toBe("unavailable");
    expect(
      screen.getByText("docker.notEnabled", { ignore: "[role=status]" }),
    ).toBeTruthy();
    expect(screen.getByText("docker.notEnabledHint")).toBeTruthy();
    expect(screen.getByText("open editor")).toBeTruthy();
    expect(screen.getByText("connection.retry")).toBeTruthy();
    expect(document.querySelector("[data-slot=advanced-block]")).toBeNull();
  });

  it("covers only the card over a live view", () => {
    render(<ConnectionScreen overlay status="error" host="web-1" />);
    const layer = card()!;
    expect(layer.className).toContain("pointer-events-none");
    expect(layer.style.backgroundColor).toBe("");
    expect(layer.getAttribute("data-check-bg")).toBe("skip");
  });

  it("closes the tab it sits in, as Cancel while connecting and Close after", async () => {
    const close = vi.fn();
    const { rerender } = render(
      <SurfaceScope kind="tab" onClose={close}>
        <ConnectionScreen status="connecting" host="web-1" />
      </SurfaceScope>,
    );
    fireEvent.click(await screen.findByText("connection.cancel"));
    rerender(
      <SurfaceScope kind="tab" onClose={close}>
        <ConnectionScreen status="error" host="web-1" />
      </SurfaceScope>,
    );
    fireEvent.click(screen.getByText("connection.close"));
    expect(close).toHaveBeenCalledTimes(2);
  });

  it("prefers its own close and can hide it", () => {
    const own = vi.fn();
    const { rerender } = render(
      <SurfaceScope kind="tab" onClose={() => {}}>
        <ConnectionScreen status="error" onClose={own} />
      </SurfaceScope>,
    );
    fireEvent.click(screen.getByText("connection.close"));
    expect(own).toHaveBeenCalledTimes(1);

    rerender(
      <SurfaceScope kind="tab" onClose={() => {}}>
        <ConnectionScreen status="error" onClose={false} />
      </SurfaceScope>,
    );
    expect(screen.queryByText("connection.close")).toBeNull();
  });

  it("shows no close outside a tab", () => {
    render(<ConnectionScreen status="error" />);
    expect(screen.queryByText("connection.close")).toBeNull();
  });

  it("falls back to the last logged error for the reason", () => {
    render(
      withLog(
        [
          { type: "error", stage: "connection", message: "old" },
          { type: "info", stage: "connection", message: "trying" },
          { type: "error", stage: "connection", message: "Docker not found" },
        ],
        <ConnectionScreen status="error" />,
      ),
    );
    expect(screen.getAllByText("Docker not found").length).toBeGreaterThan(1);
  });

  it("finds a known reason in the log under a vague error", () => {
    render(
      withLog(
        [
          {
            type: "error",
            stage: "tcp",
            message:
              "TCP connection failed: connect ECONNREFUSED 10.0.0.5:2222",
          },
          {
            type: "error",
            stage: "connection",
            message: "Failed to connect to SSH: Connection failed",
          },
        ],
        <ConnectionScreen status="error" errorDetail="Connection failed" />,
      ),
    );
    expect(screen.getByText("connection.reason.refused")).toBeTruthy();
  });

  it("shows extra actions only once it stops", async () => {
    const { rerender } = render(
      <ConnectionScreen
        status="connecting"
        host="web-1"
        extraActions={<button>request access</button>}
      />,
    );
    await waitFor(() => expect(screen.getByText("web-1")).toBeTruthy());
    expect(screen.queryByText("request access")).toBeNull();
    rerender(
      <ConnectionScreen
        status="error"
        host="web-1"
        extraActions={<button>request access</button>}
      />,
    );
    expect(screen.getByText("request access")).toBeTruthy();
  });

  it("renders nothing once connected", () => {
    const { container } = render(<ConnectionScreen status="connected" />);
    expect(container.innerHTML).toBe("");
  });

  it("can show an empty state in place of the card", () => {
    render(
      <ConnectionScreen status="connected" emptyState={<p>nothing here</p>} />,
    );
    expect(screen.getByText("nothing here")).toBeTruthy();
  });

  it("shows the no answer action only for a host that did not answer", () => {
    const show = (props: object) => {
      cleanup();
      render(
        <ConnectionScreen
          status="error"
          noAnswerAction={<i>wake</i>}
          {...props}
        />,
      );
      return screen.queryByText("wake") !== null;
    };
    expect(show({ errorDetail: "connect ETIMEDOUT 10.0.0.1:22" })).toBe(true);
    expect(show({ errorDetail: "connect EHOSTUNREACH" })).toBe(true);
    expect(show({ errorDetail: "connect ECONNREFUSED" })).toBe(false);
    expect(show({ errorDetail: "Authentication failed" })).toBe(false);
    expect(show({ status: "connecting" })).toBe(false);
  });

  it("offers a terminal first when the host key has to be checked", () => {
    const open = vi.fn();
    const props = {
      status: "error" as const,
      host: "web-01",
      onOpenTerminal: open,
      onManualRetry: vi.fn(),
    };
    const { rerender } = render(
      <ConnectionScreen {...props} errorDetail="Connection refused" />,
    );
    expect(screen.queryByText("connection.openTerminal")).toBeNull();
    rerender(
      <ConnectionScreen
        {...props}
        errorDetail="This host's SSH key is not trusted yet. Open a terminal."
      />,
    );
    fireEvent.click(screen.getByText("connection.openTerminal"));
    expect(open).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["connect ECONNREFUSED 10.0.0.1:22", true],
    ["connect ETIMEDOUT", true],
    ["All configured authentication methods failed", false],
  ])("offers the check after %s: %s", (errorDetail, offered) => {
    render(
      <ConnectionScreen
        status="error"
        errorDetail={errorDetail}
        checkAction={<button>check</button>}
      />,
    );
    expect(!!screen.queryByText("check")).toBe(offered);
  });
});
