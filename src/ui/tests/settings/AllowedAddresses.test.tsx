import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  get: vi.fn(),
  update: vi.fn(),
  confirm: vi.fn(),
}));
vi.mock("@/api/settings-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getAllowedAddresses: h.get,
  updateAllowedAddresses: h.update,
}));
vi.mock("@/components/surface/surface-scope", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useConfirm: () => h.confirm,
}));
vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));

import { ApiError } from "@/api/client";
import { AllowedAddresses } from "@/settings/server/AllowedAddresses";

const STATE = {
  scope: "all",
  addresses: ["10.0.0.0/8"],
  yourAddress: "10.0.0.5",
  turnedOff: false,
  trustedProxiesSet: true,
};

beforeEach(() => h.get.mockResolvedValue(STATE));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

async function typeList(value: string) {
  render(<AllowedAddresses />);
  await screen.findByDisplayValue("10.0.0.0/8");
  fireEvent.change(screen.getByLabelText("settings.security.allowedList"), {
    target: { value },
  });
  fireEvent.click(screen.getByRole("button", { name: "common.save" }));
}

describe("AllowedAddresses", () => {
  it("saves the list", async () => {
    h.update.mockResolvedValue({ scope: "all", addresses: ["10.0.0.5"] });
    await typeList(" 10.0.0.5 \n\n");
    await waitFor(() =>
      expect(h.update).toHaveBeenCalledWith(
        { scope: "all", addresses: ["10.0.0.5"] },
        false,
      ),
    );
    expect(h.confirm).not.toHaveBeenCalled();
  });

  it("forces a list without your own address only after a confirm", async () => {
    h.update.mockRejectedValueOnce(new ApiError("no", 409, "ADDRESS_LOCKOUT"));
    h.confirm.mockResolvedValue(false);
    await typeList("192.0.2.1");
    await waitFor(() => expect(h.confirm).toHaveBeenCalledOnce());
    expect(h.update).toHaveBeenCalledOnce();

    h.update.mockRejectedValueOnce(new ApiError("no", 409, "ADDRESS_LOCKOUT"));
    h.update.mockResolvedValueOnce({ scope: "all", addresses: ["192.0.2.1"] });
    h.confirm.mockResolvedValue(true);
    const save = screen.getByRole<HTMLButtonElement>("button", {
      name: "common.save",
    });
    await waitFor(() => expect(save.disabled).toBe(false));
    fireEvent.click(save);
    await waitFor(() =>
      expect(h.update).toHaveBeenLastCalledWith(
        { scope: "all", addresses: ["192.0.2.1"] },
        true,
      ),
    );
  });

  it("points at a line that is no address", async () => {
    h.update.mockRejectedValue(new ApiError("no", 400, "INVALID_ADDRESS"));
    await typeList("nonsense");
    expect(await screen.findByText("settings.addressInvalid")).toBeTruthy();
  });

  it("says when the server has it turned off", async () => {
    h.get.mockResolvedValue({ ...STATE, turnedOff: true });
    render(<AllowedAddresses />);
    expect(
      await screen.findByText("settings.security.allowedOff"),
    ).toBeTruthy();
  });
});
