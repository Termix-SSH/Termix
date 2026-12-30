import { ENV_MODE, getSftp, sftpRead, sftpSave } from "./stack-io.js";
import type { VersionKind, VersionOrigin } from "./history.js";
import { findStackCompose } from "./layout.js";
import type { DockerSession } from "./sessions.js";
import type { StackScope } from "./stack-scope.js";

export type StackVersions = ReturnType<typeof createStackVersions>;

/** Writes stack files and keeps their earlier versions. */
export function createStackVersions({
  history,
  layoutOf,
  bestEffort,
}: StackScope) {
  /**
   * Writes a stack's compose or env file and keeps both what was there and
   * what replaced it.
   */
  const writeStackFile = async (
    session: DockerSession,
    root: string,
    name: string,
    kind: VersionKind,
    content: string,
    origin: VersionOrigin,
  ) => {
    const layout = await layoutOf(session, root, name);
    const sftp = await getSftp(session.client);
    try {
      const { dir } = layout;
      const existing = await findStackCompose(sftp, layout);
      if (!existing) {
        throw Object.assign(new Error("Stack not found"), { status: 404 });
      }
      const target =
        kind === "compose" ? `${dir}/${existing.file}` : `${dir}/.env`;
      const before =
        kind === "compose" ? existing.content : await sftpRead(sftp, target);
      const entry = { hostId: session.hostId, stack: name, kind };
      if (before !== null) {
        await history.record({ ...entry, content: before }, "host");
      }
      const newMode = kind === "env" ? ENV_MODE : undefined;
      await sftpSave(sftp, target, content, newMode);
      await bestEffort(session, name, () =>
        history.record({ ...entry, content }, origin, session.userId),
      );
    } finally {
      sftp.end();
    }
  };

  /** Keeps a change made on the host; loading a stack never fails over it. */
  const noteHostFiles = (
    session: DockerSession,
    name: string,
    compose: string | null,
    env: string | null,
  ) =>
    bestEffort(session, name, async () => {
      const entry = { hostId: session.hostId, stack: name };
      if (compose !== null) {
        await history.noteHost({
          ...entry,
          kind: "compose",
          content: compose,
        });
      }
      if (env !== null) {
        await history.noteHost({ ...entry, kind: "env", content: env });
      }
    });

  /** Keeps a Git stack's files around a clone or pull. */
  const keepFiles = (
    session: DockerSession,
    root: string,
    name: string,
    how: "created" | "before" | "after",
  ) =>
    bestEffort(session, name, async () => {
      if (how === "created") await history.forget(session.hostId, name);
      const layout = await layoutOf(session, root, name);
      const sftp = await getSftp(session.client);
      let compose: string | null;
      let env: string | null;
      try {
        compose = (await findStackCompose(sftp, layout))?.content ?? null;
        env = await sftpRead(sftp, `${layout.dir}/.env`);
      } finally {
        sftp.end();
      }
      const origin = how === "before" ? "host" : "git";
      const savedBy = how === "before" ? null : session.userId;
      for (const [kind, content] of [
        ["compose", compose],
        ["env", env],
      ] as const) {
        if (content === null) continue;
        await history.record(
          { hostId: session.hostId, stack: name, kind, content },
          origin,
          savedBy,
        );
      }
    });

  return { writeStackFile, noteHostFiles, keepFiles };
}
