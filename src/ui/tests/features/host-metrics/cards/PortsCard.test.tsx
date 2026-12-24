import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import type {
  ListeningPort,
  ServerMetrics,
} from "../../../../../types/host-metrics/metrics";

vi.mock("@/app-api", () => ({
  useTranslation: () => ({ t: (k: string) => k }),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (k: string) => k }),
}));
import { PortsCard } from "@/features/host-metrics/cards/PortsCard";
import { filterPorts } from "@/features/host-metrics/cards/filter-ports";

afterEach(cleanup);

const ports: ListeningPort[] = [
  {
    protocol: "tcp",
    localAddress: "0.0.0.0",
    localPort: 22,
    pid: 10,
    process: "sshd",
  },
  {
    protocol: "tcp",
    localAddress: "127.0.0.1",
    localPort: 5432,
    pid: 20,
    process: "postgres",
  },
  {
    protocol: "udp",
    localAddress: "0.0.0.0",
    localPort: 53,
    pid: 30,
    process: "dnsmasq",
  },
];
const metrics = (list: ListeningPort[]) =>
  ({ ports: { ports: list } }) as unknown as ServerMetrics;

describe("filterPorts", () => {
  it("matches port, process, pid and address", () => {
    expect(filterPorts(ports, "22", "all").map((p) => p.localPort)).toEqual([
      22,
    ]);
    expect(filterPorts(ports, "POST", "all").map((p) => p.localPort)).toEqual([
      5432,
    ]);
    expect(filterPorts(ports, "30", "all").map((p) => p.localPort)).toEqual([
      53,
    ]);
    expect(filterPorts(ports, "127.", "all").map((p) => p.localPort)).toEqual([
      5432,
    ]);
  });

  it("filters by protocol", () => {
    expect(filterPorts(ports, "", "udp").map((p) => p.localPort)).toEqual([53]);
    expect(filterPorts(ports, " ", "tcp")).toHaveLength(2);
  });
});

describe("PortsCard", () => {
  it("searches from the full width row under the header", () => {
    render(<PortsCard metrics={metrics(ports)} />);
    const bar = document.querySelector("[data-slot=card-toolbar]")!;
    const search = screen.getByPlaceholderText("hostMetrics.ports.search");
    expect(bar).toContainElement(search);
    fireEvent.change(search, { target: { value: "ssh" } });
    expect(screen.getAllByRole("row")).toHaveLength(2);
    fireEvent.change(search, { target: { value: "nothing" } });
    expect(screen.getByText("hostMetrics.ports.noMatch")).toBeInTheDocument();
  });

  it("shows a socket that ss lists twice as two rows", () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    render(<PortsCard metrics={metrics([ports[0], { ...ports[0] }])} />);
    expect(screen.getAllByRole("row")).toHaveLength(3);
    expect(errors).not.toHaveBeenCalledWith(
      expect.stringContaining("same key"),
      expect.anything(),
      expect.anything(),
    );
    errors.mockRestore();
  });

  it("says when the host sent no ports", () => {
    render(<PortsCard metrics={metrics([])} />);
    expect(screen.getByText("hostMetrics.ports.noData")).toBeInTheDocument();
  });
});
