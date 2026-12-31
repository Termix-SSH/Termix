import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/app-api", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/components/surface/surface-scope", () => ({
  InlineView: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

import { CompressDialog } from "@/features/file-manager/components/CompressDialog";

const dialog = (names: string[]) => (
  <CompressDialog
    open
    onOpenChange={() => {}}
    fileNames={names}
    onCompress={() => {}}
  />
);

const nameBox = () =>
  screen.getByPlaceholderText<HTMLInputElement>("fileManager.enterArchiveName");

describe("CompressDialog", () => {
  it("keeps the typed name when the screen behind it redraws", () => {
    const view = render(dialog(["report.txt"]));
    fireEvent.change(nameBox(), { target: { value: "mine" } });
    view.rerender(dialog(["report.txt"]));
    expect(nameBox().value).toBe("mine");
  });

  it("suggests the whole name for a dot file", () => {
    render(dialog([".config"]));
    expect(nameBox().value).toBe(".config");
  });
});
