import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, screen } from "@testing-library/react";
import { renderWithApp } from "../../../../backend/plugins/sdk/testing";
import type { TermixApp } from "@/app-api";
import { HostEditView } from "@/hosts/editor/HostEditView";

let dispose: (() => void) | null = null;

afterEach(() => {
  dispose?.();
  dispose = null;
  cleanup();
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
