import { afterEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";
import { renderWithApp } from "../../../../backend/plugins/sdk/testing";
import type { TermixApp } from "@/app-api";
import { HostEditView } from "@/hosts/editor/HostEditView";

let dispose: (() => void) | null = null;

afterEach(() => {
  dispose?.();
  dispose = null;
  cleanup();
});

async function renderEditor(draft?: Record<string, unknown>) {
  const rendered = await renderWithApp(
    {
      activate: (given: TermixApp) => {
        given.registerPanel("editor", () => (
          <HostEditView host={null} hosts={[]} draft={draft as never} />
        ));
      },
    } as never,
    {
      manifest: {
        contributes: { panels: [{ id: "editor" }], hostEditorSections: [] },
      } as never,
    },
  );
  rendered.renderPanel("editor");
  return screen.findByRole("button", { name: /^(Save|common.save)$/ });
}

describe("Edit host save with errors", () => {
  const seen: Element[] = [];
  const watch = () => {
    seen.length = 0;
    Element.prototype.scrollIntoView = vi.fn(function (this: Element) {
      seen.push(this);
    });
  };

  it("scrolls to the missing address and focuses it", async () => {
    watch();
    fireEvent.click(await renderEditor());
    await waitFor(() => expect(seen.length).toBe(1));
    expect(seen[0].getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(seen[0]);
  });

  it("opens the closed group that holds the wrong field", async () => {
    watch();
    const save = await renderEditor({ ip: "10.0.0.9" });
    const tab = screen.getByText(/^(Network|hostEditor.group.network)$/);
    const network = () =>
      document.querySelector('[data-host-editor-group="network"]');
    fireEvent.click(tab);
    // The fields open under the buttons, so a picked group comes into view.
    expect(seen).toHaveLength(1);
    fireEvent.change(document.querySelector('[id$="-mac"]')!, {
      target: { value: "nonsense" },
    });
    fireEvent.click(tab);
    expect(network()).toBeNull();
    expect(seen).toHaveLength(1);
    seen.length = 0;
    fireEvent.click(save);
    await waitFor(() => expect(seen.length).toBe(1));
    expect(network()?.contains(seen[0])).toBe(true);
  });
});

describe("Edit host sections", () => {
  it("lists a section a plugin registers after the editor opened", async () => {
    let app: TermixApp | null = null;
    const rendered = await renderWithApp(
      {
        activate: (given: TermixApp) => {
          app = given;
          given.registerPanel("editor", () => (
            <HostEditView host={null} hosts={[]} />
          ));
        },
      } as never,
      {
        manifest: {
          contributes: { panels: [{ id: "editor" }], hostEditorSections: [] },
        } as never,
      },
    );
    rendered.renderPanel("editor");
    await screen.findByRole("button", { name: /^(Save|common.save)$/ });
    const strip = () =>
      document.querySelector('[data-slot="tab-strip"]')?.textContent ?? "";
    expect(strip()).not.toContain("late");
    act(() => {
      dispose = app!.registerHostEditorSection({
        id: "late",
        group: "top",
        titleKey: "late.title",
        component: () => null,
      } as never);
    });
    expect(strip()).toContain("late");
  });

  it("shows a locked host read only with who manages it", async () => {
    const host = {
      id: 5,
      name: "locked-box",
      ip: "10.0.0.5",
      port: 22,
      username: "root",
      authType: "password",
      enableSsh: true,
      lock: {
        pluginId: "hosts-config",
        pluginName: "Hosts Config",
        note: "From hosts.yaml",
      },
    };
    const rendered = await renderWithApp(
      {
        activate: (given: TermixApp) => {
          given.registerPanel("editor", () => (
            <HostEditView host={host as never} hosts={[host as never]} />
          ));
        },
      } as never,
      {
        manifest: {
          contributes: { panels: [{ id: "editor" }], hostEditorSections: [] },
        } as never,
      },
    );
    rendered.renderPanel("editor");
    expect(await screen.findByText(/Hosts Config/)).toBeTruthy();
    expect(screen.getByText("From hosts.yaml")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Save/ })).toBeNull();
    const fields = document.querySelector('[data-slot="form-page"] fieldset');
    expect((fields as HTMLFieldSetElement).disabled).toBe(true);
    // The tool buttons still open, the fields inside stay locked.
    const tab = document.querySelector<HTMLButtonElement>(
      '[data-slot="tab-strip"] [role="tab"]',
    );
    expect(tab?.disabled).toBe(false);
    act(() => tab!.click());
    const group = document.querySelector("fieldset[data-host-editor-group]");
    expect((group as HTMLFieldSetElement).disabled).toBe(true);
  });
});
