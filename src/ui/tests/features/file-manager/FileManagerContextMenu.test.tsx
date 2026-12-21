import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));

const { FileManagerContextMenu } =
  await import("@/features/file-manager/FileManagerContextMenu");

const folder = { name: "data", path: "/srv/data", type: "directory" as const };

afterEach(cleanup);

describe("FileManagerContextMenu download", () => {
  it("offers a folder as an archive without the desktop's local pane", () => {
    const onDownload = vi.fn();
    render(
      <FileManagerContextMenu
        x={10}
        y={10}
        files={[folder]}
        isVisible
        onClose={vi.fn()}
        onDownload={onDownload}
        canDownloadFolders
      />,
    );
    fireEvent.click(screen.getByText("fileManager.downloadFolderAsArchive"));
    expect(onDownload).toHaveBeenCalledWith([folder]);
  });

  it("says local folder when the local pane takes it", () => {
    render(
      <FileManagerContextMenu
        x={10}
        y={10}
        files={[folder]}
        isVisible
        onClose={vi.fn()}
        onDownload={vi.fn()}
        canDownloadFolders
        downloadFoldersToLocalPane
      />,
    );
    expect(screen.getByText("fileManager.downloadToLocalFolder")).toBeTruthy();
  });
});

describe("FileManagerContextMenu other side", () => {
  const file = { name: "a.txt", path: "/srv/a.txt", type: "file" as const };

  it("copies and moves picked files to the other SFTP side", () => {
    const onSend = vi.fn();
    render(
      <FileManagerContextMenu
        x={10}
        y={10}
        files={[file]}
        isVisible
        onClose={vi.fn()}
        peer={{ peerName: "beta", onSend }}
      />,
    );
    fireEvent.click(screen.getByText("sftpTransfer.copyTo"));
    expect(onSend).toHaveBeenLastCalledWith([file], false);
    fireEvent.click(screen.getByText("sftpTransfer.moveTo"));
    expect(onSend).toHaveBeenLastCalledWith([file], true);
  });

  it("has no other side entries without one", () => {
    render(
      <FileManagerContextMenu
        x={10}
        y={10}
        files={[file]}
        isVisible
        onClose={vi.fn()}
        peer={{ onSend: vi.fn() }}
      />,
    );
    expect(screen.queryByText("sftpTransfer.copyTo")).toBeNull();
  });
});
