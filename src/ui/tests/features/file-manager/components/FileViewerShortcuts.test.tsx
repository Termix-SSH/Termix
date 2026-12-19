import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FileViewerShortcuts } from "@/features/file-manager/components/FileViewerShortcuts";

vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app-api")>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));

afterEach(cleanup);

describe("FileViewerShortcuts", () => {
  it("lists the search and editing keys", () => {
    const { getByText } = render(<FileViewerShortcuts onClose={() => {}} />);
    expect(getByText("fileManager.searchAndReplace")).toBeTruthy();
    expect(getByText("fileManager.editing")).toBeTruthy();
    for (const key of ["Ctrl+F", "Shift+F3", "Ctrl+S", "Ctrl+Space", "Alt+↓"]) {
      expect(getByText(key)).toBeTruthy();
    }
    expect(getByText("fileManager.moveLineDown")).toBeTruthy();
  });

  it("closes from its button", () => {
    const onClose = vi.fn();
    const { getByLabelText } = render(
      <FileViewerShortcuts onClose={onClose} />,
    );
    fireEvent.click(getByLabelText("common.close"));
    expect(onClose).toHaveBeenCalled();
  });
});
