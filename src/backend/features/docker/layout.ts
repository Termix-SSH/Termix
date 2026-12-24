// Where a stack's files are. A Git stack keeps its compose file wherever the
// repository has it; any other stack has it at the top of its folder.
import { posix } from "node:path";
import type { SFTPWrapper } from "ssh2";
import type { GitStack } from "./git/store.js";
import { findComposeFile, sftpRead } from "./stack-io.js";

export interface StackLayout {
  /** The folder compose runs in, with the env file. */
  dir: string;
  /** The Git stack's compose file in that folder, or null to look for one. */
  file: string | null;
  git: GitStack | null;
}

export function stackLayout(
  root: string,
  name: string,
  git: GitStack | null,
): StackLayout {
  const base = `${root}/${name}`;
  if (!git) return { dir: base, file: null, git: null };
  const sub = posix.dirname(git.composePath);
  return {
    dir: sub === "." ? base : `${base}/${sub}`,
    file: posix.basename(git.composePath),
    git,
  };
}

/** The compose file of a stack and its content, or null when there is none. */
export async function findStackCompose(
  sftp: SFTPWrapper,
  layout: StackLayout,
): Promise<{ file: string; content: string } | null> {
  if (!layout.file) return findComposeFile(sftp, layout.dir);
  const content = await sftpRead(sftp, `${layout.dir}/${layout.file}`);
  return content === null ? null : { file: layout.file, content };
}
