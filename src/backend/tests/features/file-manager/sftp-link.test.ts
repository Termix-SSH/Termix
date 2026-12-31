import { describe, expect, it } from "vitest";
import {
  sftpLink,
  type LinkCalls,
} from "../../../features/file-manager/sftp-link.js";

/** A home folder of "~"; a swapped server takes the two paths backwards. */
function server(swapped: boolean, files: string[] = []) {
  const links = new Map<string, string>();
  const plain = new Set(files);
  const full = (path: string) => (path.startsWith("/") ? path : `~/${path}`);
  const exists = (path: string) =>
    links.has(full(path)) || plain.has(full(path));
  const calls: LinkCalls = {
    async symlink(target, link) {
      const [to, at] = swapped ? [link, target] : [target, link];
      if (exists(at) || at.startsWith("/denied/")) throw new Error("refused");
      links.set(full(at), to);
    },
    async readlink(path) {
      const value = links.get(full(path));
      if (value === undefined) throw new Error("not a link");
      return value;
    },
    async exists(path) {
      return exists(path);
    },
    async unlink(path) {
      links.delete(full(path));
      plain.delete(full(path));
    },
  };
  return { calls, links, plain };
}

describe("symbolic links over SFTP", () => {
  for (const swapped of [false, true]) {
    describe(swapped ? "on a server that swaps" : "on a normal server", () => {
      it("makes a link to a file and leaves the file alone", async () => {
        const sftp = server(swapped, ["/a/file"]);
        await sftpLink(sftp.calls, "/a/file", "/a/link");
        expect([...sftp.links]).toEqual([["/a/link", "/a/file"]]);
        expect([...sftp.plain]).toEqual(["/a/file"]);
      });

      it("makes a relative and a broken link with no stray one", async () => {
        const sftp = server(swapped);
        await sftpLink(sftp.calls, "gone", "/a/link");
        expect([...sftp.links]).toEqual([["/a/link", "gone"]]);
      });

      it("says so when the server refuses, and leaves nothing", async () => {
        const sftp = server(swapped, ["/a/file"]);
        await expect(
          sftpLink(sftp.calls, "/a/file", "/denied/link"),
        ).rejects.toThrow("refused");
        expect([...sftp.links]).toEqual([]);
        expect([...sftp.plain]).toEqual(["/a/file"]);
      });
    });
  }

  it("never removes what was at the target before", async () => {
    const sftp = server(true);
    sftp.links.set("/a/back", "/a/link");
    await sftpLink(sftp.calls, "/a/back", "/a/link");
    expect([...sftp.links]).toEqual([
      ["/a/back", "/a/link"],
      ["/a/link", "/a/back"],
    ]);
  });
});
