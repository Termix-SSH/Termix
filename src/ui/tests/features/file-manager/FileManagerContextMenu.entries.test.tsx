import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));

const { FileManagerContextMenu } =
  await import("@/features/file-manager/FileManagerContextMenu");

type Props = React.ComponentProps<typeof FileManagerContextMenu>;

afterEach(cleanup);

const run = vi.fn();
const everything: Omit<Props, "files"> = {
  x: 1,
  y: 1,
  isVisible: true,
  onClose: run,
  onDownload: run,
  onRename: run,
  onCopy: run,
  onCut: run,
  onDelete: run,
  onProperties: run,
  onUpload: run,
  onNewFolder: run,
  onNewFile: run,
  onRefresh: run,
  onPaste: run,
  onPreview: run,
  onFollow: run,
  onOpenHex: run,
  onChangePermissions: run,
  onCreateLink: run,
  onEditLink: run,
  onOpenExternally: run,
  hasClipboard: true,
  onOpenTerminal: run,
  onRunExecutable: run,
  onPinFile: run,
  onUnpinFile: run,
  onAddShortcut: run,
  currentPath: "/srv",
  onExtractArchive: run,
  onCompress: run,
  onCopyPath: run,
  onCopyFolderLink: run,
  onTransferToHost: run,
};

/** The menu from top to bottom, with "-" for a line. */
const entries = () =>
  Array.from(screen.getByRole("menu").children, (child) =>
    child.getAttribute("role") === "separator" ? "-" : child.textContent,
  );

const show = (props: Partial<Props> & Pick<Props, "files">) => {
  render(<FileManagerContextMenu {...everything} {...props} />);
  return entries();
};

describe("the file menu from top to bottom", () => {
  it("for an executable archive", () => {
    expect(
      show({
        files: [
          {
            name: "a.tar.gz",
            path: "/srv/a.tar.gz",
            type: "file",
            executable: true,
          },
        ],
      }),
    ).toMatchInlineSnapshot(`
      [
        "fileManager.openTerminalInFileLocation",
        "fileManager.run",
        "-",
        "fileManager.preview",
        "fileManager.follow.follow",
        "fileManager.openAsHex",
        "fileManager.openExternalEditor",
        "fileManager.downloadFileCtrl+D",
        "transfer.copyToHost",
        "transfer.moveToHost",
        "fileManager.extractArchive",
        "fileManager.compressFile",
        "fileManager.pinFile",
        "-",
        "fileManager.renameF2",
        "fileManager.copyCtrl+C",
        "fileManager.cutCtrl+X",
        "fileManager.copyPath",
        "-",
        "fileManager.links.createTo",
        "fileManager.changePermissions",
        "fileManager.properties",
        "-",
        "fileManager.deleteDelete",
      ]
    `);
  });

  it("for two folders", () => {
    expect(
      show({
        files: [
          { name: "a", path: "/srv/a", type: "directory" },
          { name: "b", path: "/srv/b", type: "directory" },
        ],
      }),
    ).toMatchInlineSnapshot(`
      [
        "fileManager.openTerminalInFolder",
        "-",
        "transfer.copyItemsToHost",
        "transfer.moveItemsToHost",
        "fileManager.compressFiles",
        "-",
        "fileManager.copyFilesCtrl+C",
        "fileManager.cutFilesCtrl+X",
        "fileManager.copyPaths",
        "-",
        "fileManager.deleteFilesDelete",
      ]
    `);
  });

  it("for the folder's own background", () => {
    expect(show({ files: [] })).toMatchInlineSnapshot(`
      [
        "fileManager.openTerminalHere",
        "fileManager.uploadFileCtrl+U",
        "-",
        "fileManager.newFolder",
        "fileManager.newFile",
        "fileManager.links.new",
        "-",
        "fileManager.refreshCtrl+Y",
        "fileManager.pasteCtrl+V",
        "-",
        "fileManager.copyCurrentFolderLink",
      ]
    `);
  });

  it("with nothing but delete", () => {
    render(
      <FileManagerContextMenu
        x={1}
        y={1}
        isVisible
        onClose={run}
        onDelete={run}
        files={[{ name: "a", path: "/a", type: "file" }]}
      />,
    );
    expect(entries()).toMatchInlineSnapshot(`
      [
        "fileManager.deleteDelete",
      ]
    `);
  });
});

describe("what the file menu does", () => {
  it("opens a terminal in / for a file at the top of the host", () => {
    const onOpenTerminal = vi.fn();
    show({
      files: [{ name: "vmlinuz", path: "/vmlinuz", type: "file" }],
      onOpenTerminal,
    });
    fireEvent.click(
      screen.getByRole("menuitem", {
        name: "fileManager.openTerminalInFileLocation",
      }),
    );
    expect(onOpenTerminal).toHaveBeenCalledWith("/");
  });

  it("shows the new file keys only where they work", () => {
    vi.stubGlobal("electronAPI", { isElectron: true });
    expect(show({ files: [] })).toEqual(
      expect.arrayContaining([
        "fileManager.newFolderCtrl+Shift+N",
        "fileManager.newFileCtrl+N",
      ]),
    );
    vi.unstubAllGlobals();
  });
});
