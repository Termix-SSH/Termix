import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

const save = vi.hoisted(() => vi.fn(async () => ({})));
vi.mock("@/api/smart-folders-api", () => ({ saveSmartFolder: save }));
vi.mock("@/hooks/useSshAuthProviders", () => ({
  useSshAuthProviders: () => ({
    providers: [{ type: "password", labelKey: "Password" }],
    loaded: true,
    find: () => undefined,
  }),
}));
vi.mock("@/settings/use-plugin-host-sections", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  usePluginHostSections: () => [],
}));

import { SmartFolderDialog } from "@/sidebar/SmartFolderDialog";
import { fromDraft, toDraft } from "@/sidebar/smart-folder-drafts";

afterEach(() => {
  cleanup();
  save.mockClear();
});

describe("smart folder drafts", () => {
  it("round trips every rule shape", () => {
    for (const rule of [
      { field: "tag", values: ["a"] },
      { field: "text", values: ["a", "b"] },
      { field: "customField", name: "rack", values: ["1"] },
      { field: "lastUsed", days: 30, older: true },
    ] as const) {
      expect(fromDraft(toDraft(structuredClone(rule) as never))).toEqual(rule);
    }
  });
});

describe("SmartFolderDialog", () => {
  it("saves a new folder once it has a name and a full rule", async () => {
    const onClose = vi.fn();
    render(
      <SmartFolderDialog
        folder={null}
        rules={[{ field: "text", values: ["web"] }]}
        hosts={[{ tags: ["prod"], customFields: [{ name: "Rack" }] }]}
        onClose={onClose}
      />,
    );
    const submit = screen.getByRole("button", { name: /common\.save|save/i });
    expect((submit as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getAllByRole("textbox")[0], {
      target: { value: "Web" },
    });
    fireEvent.click(submit);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(save).toHaveBeenCalledWith(null, {
      name: "Web",
      rules: { match: "all", rules: [{ field: "text", values: ["web"] }] },
    });
  });

  it("keeps save off while a rule is empty", () => {
    render(
      <SmartFolderDialog
        folder={{
          id: 2,
          syncId: "x",
          name: "Prod",
          rules: { match: "any", rules: [] },
        }}
        hosts={[]}
        onClose={() => {}}
      />,
    );
    const submit = screen.getByRole("button", { name: /common\.save|save/i });
    expect((submit as HTMLButtonElement).disabled).toBe(true);
  });
});
