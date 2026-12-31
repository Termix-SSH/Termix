import {
  createSSHFolder,
  deleteSSHItem,
  moveSSHItem,
  transferItemsOnHost,
} from "../api/ssh-file-mutations";
import { listSSHFiles } from "../api/ssh-file-operations-api";
import { transferToHost } from "../api/transfer-api";
import { waitForTransfer } from "./file-jobs";
import type { HostCopyApi } from "./pane-transfer";

/** The real server calls behind copies on the SFTP page. */
export const paneCopyApi: HostCopyApi = {
  listFiles: async (sessionId, dir) =>
    (await listSSHFiles(sessionId, dir, { force: true })).files,
  copyOnHost: (sessionId, operation, dir, items) =>
    transferItemsOnHost(sessionId, operation, dir, items),
  copyBetween: async ({
    sourceSessionId,
    paths,
    destSessionId,
    destPath,
    move,
  }) => {
    const { transferId } = await transferToHost(
      sourceSessionId,
      paths,
      destSessionId,
      destPath,
      move,
      "auto",
    );
    const end = await waitForTransfer(transferId);
    return end.status === "success" || end.status === "partial"
      ? "done"
      : "failed";
  },
  makeFolder: async (sessionId, dir, name) => {
    await createSSHFolder(sessionId, dir, name);
  },
  moveItem: async (sessionId, from, to) => {
    await moveSSHItem(sessionId, from, to);
  },
  removeFolder: async (sessionId, path) => {
    await deleteSSHItem(sessionId, path, true, undefined, undefined, true);
  },
};
