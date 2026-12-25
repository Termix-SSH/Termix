import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import {
  PluginMemoryCell,
  PluginMemoryLow,
  PluginMemoryTotal,
} from "@/plugins/PluginMemory";
import { formatMb } from "@/plugins/plugin-memory";
import type { PluginProcessReport } from "@/api/plugins-api";
import en from "@/locales/en.json";

const report = (low: boolean): PluginProcessReport => ({
  core: { rssMb: 250 },
  plugins: [
    { pluginId: "docker", state: "ready", keepOnReason: null, rssMb: 61 },
    { pluginId: "notes", state: "stopped", keepOnReason: null, rssMb: null },
    {
      pluginId: "sso",
      state: "ready",
      keepOnReason: "auth:provide",
      rssMb: 48,
    },
  ],
  totalMb: 359,
  totalSource: "cgroup",
  pluginsMb: 109,
  running: 2,
  limitMb: 2048,
  limitSource: "container",
  low,
});

describe("plugin memory", () => {
  it("shows the total and warns only when memory is low", () => {
    render(<PluginMemoryTotal report={report(false)} />);
    expect(screen.getByTestId("plugin-memory").textContent).toContain(
      "plugins.manager.memory.total",
    );
    const { rerender } = render(<PluginMemoryLow report={report(false)} />);
    expect(screen.queryByText("plugins.manager.memory.lowBody")).toBeNull();
    rerender(<PluginMemoryLow report={report(true)} />);
    expect(screen.getByText("plugins.manager.memory.lowBody")).toBeTruthy();
  });

  it("labels plugin RSS as separate from a container's total", () => {
    const { rerender } = render(<PluginMemoryTotal report={report(false)} />);
    expect(screen.getByTestId("plugin-memory").title).toBe(
      "plugins.manager.memory.summaryContainer",
    );
    expect(en.plugins.manager.memory.summaryContainer).toContain(
      "plugin RSS {{plugins}}",
    );
    // A container without a memory limit: the limit is the machine's, the
    // total still the cgroup's.
    rerender(
      <PluginMemoryTotal
        report={{ ...report(false), limitSource: "system" }}
      />,
    );
    expect(screen.getByTestId("plugin-memory").title).toBe(
      "plugins.manager.memory.summaryContainer",
    );
    // Summed RSS, as on a host or when the cgroup can't be read.
    rerender(
      <PluginMemoryTotal report={{ ...report(false), totalSource: "rss" }} />,
    );
    expect(screen.getByTestId("plugin-memory").title).toBe(
      "plugins.manager.memory.summary",
    );
  });

  it("shows MB for running plugins and idle for stopped ones", () => {
    render(
      <>
        <PluginMemoryCell report={report(false)} pluginId="docker" />
        <PluginMemoryCell report={report(false)} pluginId="notes" />
        <PluginMemoryCell report={report(false)} pluginId="missing" />
      </>,
    );
    expect(screen.getByText("61 MB")).toBeTruthy();
    expect(screen.getByText("plugins.manager.memory.idle")).toBeTruthy();
    expect(screen.getByText("-")).toBeTruthy();
  });

  it("formats large figures in GB", () => {
    expect(formatMb(512)).toBe("512 MB");
    expect(formatMb(3584)).toBe("3.5 GB");
  });
});
