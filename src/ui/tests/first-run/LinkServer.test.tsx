import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { __setPluginHost } from "@/app-api";
import { pluginHostBridge } from "@/plugin-host/bridge";
import LinkServer from "@/first-run/LinkServer";

// The real bridge refuses SDK hooks outside a plugin's scope, like the app.
beforeAll(() => {
  try {
    __setPluginHost(pluginHostBridge);
  } catch {
    // Already set by an import.
  }
});
afterEach(cleanup);

describe("first run LinkServer", () => {
  it("draws the link form outside the Sync page", async () => {
    render(<LinkServer onClose={vi.fn()} onLinked={vi.fn()} />);
    expect(
      await screen.findByPlaceholderText("https://termix.example.com"),
    ).toBeTruthy();
    // It has no page around it to give it a title.
    expect(
      screen.getByRole("heading", { name: "sync.wizard.title" }),
    ).toBeTruthy();
  });
});
