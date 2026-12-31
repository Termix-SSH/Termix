import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { HostTemplate } from "@/types/host-templates";

const h = vi.hoisted(() => ({
  list: vi.fn(),
  rename: vi.fn(async () => ({})),
  remove: vi.fn(async () => {}),
  create: vi.fn(async () => ({})),
  confirm: vi.fn(async () => true),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/api/host-templates-api", () => ({
  getHostTemplates: h.list,
  renameHostTemplate: h.rename,
  deleteHostTemplate: h.remove,
  createHostTemplate: h.create,
}));
vi.mock("@/components/surface/surface-hooks", async (original) => ({
  ...(await original<object>()),
  useConfirm: () => h.confirm,
}));

import { SaveTemplateDialog } from "@/hosts/templates/SaveTemplateDialog";
import { StartFromTemplate } from "@/hosts/templates/StartFromTemplate";
import { hostTemplatesChanged } from "@/lib/change-events";

const web: HostTemplate = {
  id: 4,
  syncId: "a",
  name: "Web",
  setup: {},
  missing: ["credential", "jumpHosts"],
};
const show = (template: HostTemplate | null = null) => {
  const state = {
    template,
    pickTemplate: vi.fn(),
    forgetTemplate: vi.fn(),
  };
  render(<StartFromTemplate state={state} />);
  return state;
};

beforeEach(() => {
  vi.clearAllMocks();
  h.list.mockResolvedValue([web]);
});

describe("Start from", () => {
  it("shows once there is a template", async () => {
    h.list.mockResolvedValueOnce([]);
    show();
    await waitFor(() => expect(h.list).toHaveBeenCalled());
    expect(screen.queryByText("hostTemplates.startFrom")).toBeNull();
    act(() => hostTemplatesChanged.notify());
    expect(await screen.findByText("hostTemplates.startFrom")).toBeTruthy();
    expect(screen.getByText("hostTemplates.hint")).toBeTruthy();
  });

  it("picks a template and goes back to an empty host", async () => {
    const user = userEvent.setup();
    const state = show();
    await user.click(await screen.findByRole("button"));
    expect(screen.queryByText("hostTemplates.delete")).toBeNull();
    await user.click(screen.getByRole("menuitemradio", { name: "Web" }));
    expect(state.pickTemplate).toHaveBeenCalledWith(web);
  });

  it("names what is missing", async () => {
    show(web);
    expect(
      await screen.findByText("hostTemplates.missingCredential"),
    ).toBeTruthy();
    expect(screen.getByText("hostTemplates.missingJumpHosts")).toBeTruthy();
    expect(screen.queryByText("hostTemplates.missingParentHost")).toBeNull();
  });

  it("renames and deletes the picked template", async () => {
    const user = userEvent.setup();
    const state = show(web);
    await waitFor(() => expect(h.list).toHaveBeenCalled());
    await user.click(screen.getByRole("button"));
    await user.click(screen.getByText("hostTemplates.rename"));
    const input = await screen.findByRole("textbox");
    await user.clear(input);
    await user.type(input, "  Shop {Enter}");
    await waitFor(() => expect(h.rename).toHaveBeenCalledWith(4, "Shop"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await user.click(screen.getByRole("button"));
    await user.click(screen.getByText("hostTemplates.delete"));
    await waitFor(() => expect(state.forgetTemplate).toHaveBeenCalled());
    expect(h.remove).toHaveBeenCalledWith(4);
  });
});

describe("Save as template", () => {
  it("sends only the name and the host's id", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(
      <SaveTemplateDialog
        host={{ id: "12", name: "web-1", password: "x" } as never}
        onClose={onClose}
      />,
    );
    await user.click(screen.getByRole("button", { name: "common.save" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(h.create).toHaveBeenCalledWith("web-1", 12);
  });
});
