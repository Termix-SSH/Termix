import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  confirm: vi.fn(),
  read: vi.fn(),
  write: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("sonner", () => ({ toast: m.toast }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/api/trash-api", () => ({
  getTrashSettings: m.read,
  updateTrashSettings: m.write,
}));
vi.mock("@/components/surface/surface-hooks", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useConfirm: () => m.confirm,
}));

import { TrashDays } from "@/settings/server/TrashDays";

const save = async (value: string) => {
  render(<TrashDays />);
  const input = (await screen.findByRole("spinbutton")) as HTMLInputElement;
  await waitFor(() => expect(input.value).toBe("14"));
  fireEvent.change(input, { target: { value } });
  fireEvent.click(screen.getByText("common.save"));
};

beforeEach(() => {
  vi.clearAllMocks();
  m.confirm.mockResolvedValue(true);
  m.read.mockResolvedValue({ days: 14, max: 365 });
  m.write.mockImplementation(async (days: number) => ({ days, max: 365 }));
});
afterEach(() => cleanup());

describe("the trash setting", () => {
  it("saves more days without a question", async () => {
    await save("60");
    await waitFor(() => expect(m.write).toHaveBeenCalledWith(60));
    expect(m.confirm).not.toHaveBeenCalled();
  });

  it("asks before fewer days delete things", async () => {
    m.confirm.mockResolvedValue(false);
    await save("0");
    await waitFor(() =>
      expect(m.confirm).toHaveBeenCalledWith(
        expect.objectContaining({ description: "settings.data.trashOffHint" }),
      ),
    );
    expect(m.write).not.toHaveBeenCalled();
  });

  it.each(["", "-1", "1.5", "366"])("refuses %j", async (value) => {
    await save(value);
    expect(m.toast.error).toHaveBeenCalledWith("settings.data.trashRange");
    expect(m.write).not.toHaveBeenCalled();
  });

  it("says when saving fails", async () => {
    m.write.mockRejectedValue(new Error("no"));
    await save("20");
    await waitFor(() =>
      expect(m.toast.error).toHaveBeenCalledWith("settings.saveFailed"),
    );
  });
});
