import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import {
  renderWithApp,
  type RenderedPluginApp,
} from "../../../../backend/plugins/sdk/testing";
import * as feature from "@/features/vault/index";
import { LoginSection } from "@/hosts/editor/sections/LoginSection";
import { createHostEditorForm } from "@/hosts/editor/host-form-data";
import type { HostFormState } from "@/hosts/editor/use-host-form";
import { invalidateSshAuthProviders } from "@/hooks/useSshAuthProviders";
import {
  peekManageRequest,
  resetManageRequests,
} from "@/manage/manage-requests";
import type { Host } from "@/types/ui-types";
import { apiStub, locales, manifest, profile } from "./fixtures";

vi.mock("@/api/auth-methods-api", () => ({
  getSshAuthProviders: vi.fn(async () =>
    [
      { type: "password", pluginId: "core" },
      { type: "ssh-cert", pluginId: "vault" },
      { type: "vault", pluginId: "vault", aliasOf: "ssh-cert" },
      { type: "stepca", pluginId: "vault", aliasOf: "ssh-cert" },
    ].map((entry) => ({
      ...entry,
      labelKey: `hosts.filterAuth${entry.type}`,
      fields: [],
      available: true,
    })),
  ),
}));

let rendered: RenderedPluginApp | null = null;
let latest: ReturnType<typeof createHostEditorForm>;

afterEach(async () => {
  await rendered?.deactivate();
  rendered = null;
  invalidateSshAuthProviders();
  resetManageRequests();
});

function Editor({ host }: { host: Record<string, unknown> }) {
  const [form, setForm] = useState(() =>
    createHostEditorForm(host as unknown as Host),
  );
  latest = form;
  const state = {
    form,
    setForm,
    setField: (key: string, value: unknown) =>
      setForm((before) => ({ ...before, [key]: value })),
    setDirty: () => {},
    defaultsMode: false,
    lockLogin: false,
    isShared: false,
    defaults: { level: "user" },
  } as unknown as HostFormState;
  return (
    <LoginSection
      state={state}
      host={host as unknown as Host}
      credentials={[]}
    />
  );
}

const picker = () =>
  screen.findByRole("combobox", { name: locales.editor.profile });

describe("SSH certificate in the host editor", () => {
  async function open(authType: string, profileId?: number) {
    rendered = await renderWithApp(feature, {
      manifest,
      locales,
      permissions: ["vault.use"],
      api: apiStub([
        profile(),
        profile({ id: 2, name: "CA", provider: "step-ca", shared: true }),
      ]) as never,
    });
    render(
      <Editor
        host={{
          id: 9,
          name: "box",
          authType,
          pluginSettings: profileId ? { vault: { profileId } } : {},
        }}
      />,
    );
  }

  // Hosts from 26.12 carry the old type names.
  it.each(["ssh-cert", "vault", "stepca"])(
    "opens a %s host as SSH certificate with its profile",
    async (authType) => {
      await open(authType, 2);
      const select = await picker();
      await vi.waitFor(() => expect(select.textContent).toContain("CA"));
      const checked = screen
        .getAllByRole("radio")
        .filter((radio) => radio.getAttribute("aria-checked") === "true");
      expect(checked).toHaveLength(1);
      expect(checked[0].textContent).toBe(locales.hosts.filterAuthSshCert);
      expect(latest.authType).toBe(authType);
    },
  );

  it("picks a profile and links to the manager", async () => {
    await open("ssh-cert");
    const select = await picker();
    fireEvent.keyDown(select, { key: "ArrowDown" });
    fireEvent.click(await screen.findByRole("option", { name: /Prod/ }));
    expect(latest.pluginSettings.vault).toEqual({ profileId: 1 });
    fireEvent.click(screen.getByText(locales.profiles.manage));
    expect(peekManageRequest()).toEqual({
      kind: "credential-page",
      pageId: "vault.profiles",
    });
  });

  it("keeps a profile it cannot see picked", async () => {
    await open("ssh-cert", 99);
    const select = await picker();
    await vi.waitFor(() => expect(select.textContent).toContain("99"));
  });
});
