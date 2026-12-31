import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FileViewer } from "@/features/file-manager/components/FileViewer";

vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app-api")>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));

afterEach(cleanup);

describe("FileViewer markdown editing", () => {
  it("saves with Ctrl+S while the markdown textarea is focused", () => {
    const onSave = vi.fn();
    const onContentChange = vi.fn();
    const { getByText, getByPlaceholderText } = render(
      <FileViewer
        file={{ name: "notes.md", path: "/notes.md", type: "file" }}
        content="# hi"
        savedContent="# hi"
        isEditable
        onSave={onSave}
        onContentChange={onContentChange}
      />,
    );

    fireEvent.click(getByText("fileManager.edit"));
    const area = getByPlaceholderText("fileManager.startWritingMarkdown");
    area.focus();
    fireEvent.change(area, { target: { value: "# changed" } });
    fireEvent.keyDown(area, { key: "s", ctrlKey: true });

    expect(onContentChange).toHaveBeenCalledWith("# changed");
    expect(onSave).toHaveBeenCalledWith("# changed");
  });
});

describe("what the viewer shows", () => {
  const big = {
    name: "core.dump",
    path: "/core.dump",
    type: "file" as const,
    size: 60 * 1024 * 1024,
  };

  it("asks before opening a big file of unknown type as text", () => {
    const { getByText, queryByText } = render(
      <FileViewer file={big} content="abc" savedContent="abc" />,
    );
    expect(getByText("fileManager.largeFileWarning")).toBeInTheDocument();
    expect(queryByText("abc")).toBeNull();
    fireEvent.click(getByText("fileManager.openAsText"));
    expect(getByText("abc")).toBeInTheDocument();
  });

  it("says it cannot show the file after the question is declined", () => {
    const onDownload = vi.fn();
    const { getByText } = render(
      <FileViewer
        file={big}
        content="abc"
        savedContent="abc"
        onDownload={onDownload}
      />,
    );
    fireEvent.click(getByText("common.cancel"));
    expect(getByText("fileManager.cannotPreviewType")).toBeInTheDocument();
    fireEvent.click(getByText("fileManager.downloadFile"));
    expect(onDownload).toHaveBeenCalled();
  });

  it("offers save and revert only for a change, and keeps the text size", () => {
    const onSave = vi.fn();
    const onRevert = vi.fn();
    const file = { name: "a.txt", path: "/a.txt", type: "file" as const };
    const view = render(
      <FileViewer file={file} content="one" savedContent="one" isEditable />,
    );
    expect(view.queryByText("common.save")).toBeNull();
    fireEvent.click(view.getByLabelText("fileManager.increaseFontSize"));
    expect(view.getByText("15px")).toBeInTheDocument();
    expect(localStorage.getItem("fileManagerEditorFontSize")).toBe("15");
    view.rerender(
      <FileViewer
        file={file}
        content="two"
        savedContent="one"
        isEditable
        onSave={onSave}
        onRevert={onRevert}
      />,
    );
    fireEvent.click(view.getByText("common.save"));
    fireEvent.click(view.getByText("fileManager.revert"));
    expect(onSave).toHaveBeenCalled();
    expect(onRevert).toHaveBeenCalled();
  });
});
