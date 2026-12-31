import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  renderWithApp,
  type RenderedPluginApp,
} from "../../../../backend/plugins/sdk/testing";
import type { PluginManifest } from "../../../../backend/plugins/sdk/manifest";
import { manifest } from "../../../../backend/features/web-endpoint/manifest.js";
import coreStrings from "@/locales/en.json";

const api = vi.hoisted(() => ({ pageCertificates: vi.fn() }));
vi.mock("@/features/web-endpoint/api", async (original) => ({
  ...(await original<object>()),
  ...api,
}));

import * as plugin from "@/features/web-endpoint/index";

const DAY = 86_400_000;
const page = (id: string, label: string, scheme = "https") => ({
  id,
  label,
  scheme,
  port: 443,
  path: "/",
  access: "termix",
  render: "embedded",
});
const PAGES = [
  page("soon", "Router"),
  page("over", "Printer"),
  page("fine", "NAS"),
  page("new", "Switch"),
  page("plain", "Camera", "http"),
];
const known = (endpointId: string, left: number) => ({
  endpointId,
  validFrom: Date.now() - 300 * DAY,
  validTo: Date.now() + left * DAY,
});

let rendered: RenderedPluginApp | null = null;

async function show(pages: unknown[] = PAGES) {
  const host = {
    id: "1",
    name: "box",
    ip: "box.test",
    port: 22,
    pluginSettings: {
      "web-endpoint": {
        enableWebUi: true,
        webUiConfig: { endpoints: pages },
      },
    },
  };
  rendered = await renderWithApp(plugin, {
    manifest: manifest as unknown as PluginManifest,
    locales: coreStrings.features["web-endpoint"],
    permissions: ["web-endpoint.use"],
    hosts: [host],
  });
  rendered.renderSlot("host-page.tiles", { hostId: 1, isVisible: true });
}

const row = async (name: string) =>
  (await screen.findByText(name)).closest("[data-slot=list-row]")!;

beforeEach(() => {
  api.pageCertificates.mockResolvedValue([
    known("soon", 10),
    known("over", -1),
    known("fine", 200),
  ]);
});
afterEach(async () => {
  cleanup();
  await rendered?.deactivate();
  rendered = null;
});

describe("the web pages card of a host", () => {
  it("shows when each https page's certificate ends", async () => {
    await show();
    await screen.findByText(/Certificate ended/);

    const soon = await row("Router");
    expect(soon.textContent).toContain("Certificate ends");
    expect(soon.querySelector(".text-warn")).not.toBeNull();
    expect((await row("Printer")).querySelector(".text-error")).not.toBeNull();
    const fine = await row("NAS");
    expect(fine.textContent).toContain("Certificate ends");
    expect(fine.querySelector(".text-warn, .text-error")).toBeNull();
    expect((await row("Switch")).textContent).toContain(
      "No certificate date yet",
    );
    expect(screen.queryByText("Camera")).toBeNull();
  });

  it("opens the page from its row", async () => {
    await show();
    fireEvent.click(await row("Router"));

    expect(rendered!.shellCalls).toEqual([
      expect.objectContaining({ method: "openTab" }),
    ]);
  });

  it("lists the pages when the dates cannot be read", async () => {
    api.pageCertificates.mockRejectedValue(new Error("offline"));
    await show([page("soon", "Router")]);

    expect((await row("Router")).textContent).toContain(
      "No certificate date yet",
    );
  });
});
