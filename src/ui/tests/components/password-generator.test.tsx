import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
vi.mock("react-i18next", () => ({
  initReactI18next: { type: "3rdParty", init: () => {} },
  useTranslation: () => ({ t: (key: string) => key }),
}));

import { PasswordInput } from "@/components/password-input";
import {
  DEFAULT_OPTIONS,
  generatePassphrase,
  generatePassword,
  randomBelow,
} from "@/lib/password-generator";
import { PASSWORD_WORDS } from "@/lib/password-words";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("password generator", () => {
  it("makes 24 characters with every chosen kind", () => {
    for (let i = 0; i < 50; i++) {
      const password = generatePassword(DEFAULT_OPTIONS);
      expect(password).toHaveLength(24);
      expect(password).toMatch(/[a-z]/i);
      expect(password).toMatch(/\d/);
      expect(password).toMatch(/[^a-z0-9]/i);
    }
  });

  it("can leave out look alikes and kinds", () => {
    const password = generatePassword({
      ...DEFAULT_OPTIONS,
      length: 128,
      symbols: false,
      noLookAlikes: true,
    });
    expect(password).toMatch(/^[a-zA-Z0-9]+$/);
    expect(password).not.toMatch(/[0Oo1lI]/);
  });

  it("rejects values that would favour the low numbers", () => {
    const values = [0xffffffff, 7];
    vi.spyOn(crypto, "getRandomValues").mockImplementation((array) => {
      (array as Uint32Array)[0] = values.shift()!;
      return array;
    });
    expect(randomBelow(10)).toBe(7);
    expect(values).toEqual([]);
  });

  it("joins words from the whole list", () => {
    expect(new Set(PASSWORD_WORDS).size).toBe(7776);
    const words = generatePassphrase(["alpha"], 4);
    expect(words).toBe("alpha-alpha-alpha-alpha");
  });
});

describe("PasswordInput generator", () => {
  it("is only there when a form asks for it", () => {
    render(<PasswordInput aria-label="secret" />);
    expect(screen.queryByLabelText("credentialChecks.generate")).toBeNull();
  });

  it("hands the made password to the form on Use", async () => {
    const onGenerate = vi.fn();
    render(<PasswordInput aria-label="secret" onGenerate={onGenerate} />);
    fireEvent.click(
      await screen.findByLabelText("credentialChecks.generate", undefined, {
        timeout: 5000,
      }),
    );
    const result = (await screen.findByLabelText(
      "credentialChecks.result",
    )) as HTMLInputElement;
    await waitFor(() => expect(result.value).toHaveLength(24));
    const made = result.value;
    fireEvent.click(
      screen.getByRole("button", { name: "credentialChecks.use" }),
    );
    expect(onGenerate).toHaveBeenCalledWith(made);
  });
});
