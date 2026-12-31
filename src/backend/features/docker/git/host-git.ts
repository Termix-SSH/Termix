// Git on the host, as the SSH user. The script travels on stdin, so a token or
// key is never in argv, and the repository's metadata stays in
// <stacks>/.git-stacks, outside the stack folder a container may write to.
import type { Client } from "ssh2";
import {
  COMPOSE_FILES,
  errLine,
  posixScript,
  scriptError,
  shellQuote,
} from "../../../hosts/scripts/index.js";
import { MAX_OUTPUT_BYTES } from "../docker-cli.js";
import { GitInputError, type RepoUrl } from "./urls.js";

export const GIT_DIR = ".git-stacks";
const NO_GIT = "nogit";
const LOG_LIMIT = 20;
const DIFF_BYTES = 1024 * 1024;
const TIMEOUT_MS = 10 * 60_000;

export type GitAuth =
  | { kind: "token"; username: string; token: string }
  | { kind: "key"; key: string; passphrase: string };

export interface GitCommit {
  id: string;
  author: string;
  date: string;
  subject: string;
}

export interface GitChange {
  status: string;
  path: string;
}

export interface GitPreview {
  head: string;
  target: string;
  commits: GitCommit[];
  files: GitChange[];
  oldCompose: string;
  newCompose: string;
  /** Files edited on the host that a pull would overwrite. */
  localEdits: GitChange[];
}

export interface GitLocation {
  root: string;
  name: string;
}

/** A git failure with a message that is safe to show. */
export class GitError extends Error {
  status: number;
  code: string;

  constructor(message: string, code = "GIT_FAILED", status = 422) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export class NoGitError extends GitError {
  constructor() {
    super("Git is not installed on this host", "GIT_MISSING");
  }
}

const paths = ({ root, name }: GitLocation) => ({
  dir: `${root}/${name}`,
  gitDir: `${root}/${GIT_DIR}/${name}`,
});

/** Sets up git with no hooks, submodules or symlinks, and the credential. */
export function gitPrelude(repo: RepoUrl, auth: GitAuth | null): string {
  const lines = [
    `command -v git >/dev/null 2>&1 || { ${errLine(NO_GIT)}; exit 4; }`,
    "export GIT_TERMINAL_PROMPT=0 GIT_ALLOW_PROTOCOL=https:ssh GIT_LFS_SKIP_SMUDGE=1 GIT_SSH_VARIANT=ssh",
    "TMPD=$(mktemp -d) || exit 1; trap 'rm -rf -- \"$TMPD\"' EXIT",
  ];
  const config = [
    "core.hooksPath=/dev/null",
    "core.fsmonitor=false",
    "core.symlinks=false",
    "core.quotePath=false",
    "submodule.recurse=false",
    "fetch.recurseSubmodules=false",
    "http.lowSpeedLimit=100",
    "http.lowSpeedTime=60",
  ];
  const ssh = [
    "ssh",
    "-o StrictHostKeyChecking=accept-new",
    "-o ConnectTimeout=20",
    // Keeps the note about a new host key out of the error a person reads.
    "-o LogLevel=ERROR",
  ];

  if (auth?.kind === "token") {
    lines.push(
      `export TERMIX_GIT_USER=${shellQuote(auth.username)} TERMIX_GIT_TOKEN=${shellQuote(auth.token)}`,
    );
    // The empty helper drops the host's own helpers, so nothing stores the
    // token, and the new one only answers for this repository's host.
    config.push(
      "credential.helper=",
      `credential.https://${repo.host}.helper=!f() { test "$1" = get && { printf 'username=%s\\n' "$TERMIX_GIT_USER"; printf 'password=%s\\n' "$TERMIX_GIT_TOKEN"; }; :; }; f`,
    );
  }

  if (auth?.kind === "key") {
    const key = `${auth.key.replace(/\r/g, "").trimEnd()}\n`;
    lines.push(
      `(umask 077; printf '%s' ${shellQuote(key)} > "$TMPD/key") || exit 1`,
    );
    ssh.push("-i '$TMPD/key'", "-o IdentitiesOnly=yes");
    if (auth.passphrase) {
      lines.push(
        `export TERMIX_SSH_PASS=${shellQuote(auth.passphrase)}`,
        `(umask 077; printf '%s\\n' '#!/bin/sh' 'printf "%s\\n" "$TERMIX_SSH_PASS"' > "$TMPD/askpass"; chmod 700 "$TMPD/askpass") || exit 1`,
        'export SSH_ASKPASS="$TMPD/askpass" SSH_ASKPASS_REQUIRE=force',
      );
    }
  }
  if (!(auth?.kind === "key" && auth.passphrase)) ssh.push("-o BatchMode=yes");
  // Double quotes so $TMPD is filled in now; git runs it through sh again.
  lines.push(`export GIT_SSH_COMMAND="${ssh.join(" ")}"`);

  lines.push(
    `g() { git ${config.map((entry) => `-c ${shellQuote(entry)}`).join(" ")} "$@"; }`,
    `b64() { base64 | tr -d '\\n'; echo; }`,
  );
  return lines.join("\n");
}

function workTree(location: GitLocation): string {
  const { dir, gitDir } = paths(location);
  return [
    `dir=${shellQuote(dir)}; gitdir=${shellQuote(gitDir)}`,
    `[ -d "$gitdir" ] && [ -d "$dir" ] || { ${errLine("The stack's repository is missing on the host")}; exit 1; }`,
    'cd "$dir" || exit 1',
    'G() { g --git-dir="$gitdir" --work-tree="$dir" "$@"; }',
  ].join("\n");
}

export function cloneScript(
  location: GitLocation,
  repo: RepoUrl,
  auth: GitAuth | null,
  branch: string | null,
  composePath: string | null,
): string {
  const { dir, gitDir } = paths(location);
  const find = composePath
    ? `f=${shellQuote(composePath)}`
    : `f=; for c in ${COMPOSE_FILES.map(shellQuote).join(" ")}; do [ -f "$dir/$c" ] && { f=$c; break; }; done`;
  return [
    gitPrelude(repo, auth),
    `root=${shellQuote(location.root)}; dir=${shellQuote(dir)}; gitdir=${shellQuote(gitDir)}`,
    `mkdir -p -- "$root/${GIT_DIR}" || exit 1`,
    `mkdir -- "$dir" 2>/dev/null || { ${errLine("exists")}; exit 3; }`,
    'fail() { rm -rf -- "$dir" "$gitdir"; echo "SCRIPT_ERR:$1"; exit 1; }',
    'rm -rf -- "$gitdir"',
    `g clone --quiet --separate-git-dir="$gitdir" --depth 1 --single-branch --no-recurse-submodules --no-tags ${
      branch ? `--branch ${shellQuote(branch)} ` : ""
    }-- ${shellQuote(repo.url)} "$dir" || fail clone`,
    'rm -f -- "$dir/.git"',
    'G() { g --git-dir="$gitdir" --work-tree="$dir" "$@"; }',
    'cd "$dir" || fail clone',
    find,
    '[ -n "$f" ] && mode=$(G --literal-pathspecs ls-files -s -- "$f" | cut -c1-2) && [ "$mode" = 10 ] || fail nocompose',
    'echo "@@commit $(G rev-parse HEAD)"',
    'echo "@@branch $(G rev-parse --abbrev-ref HEAD)"',
    'echo "@@compose $f"',
  ].join("\n");
}

export function statusScript(location: GitLocation, repo: RepoUrl): string {
  return [
    gitPrelude(repo, null),
    workTree(location),
    'echo "@@head $(G rev-parse HEAD)"',
    "echo @@dirty; G status --porcelain --untracked-files=no | b64",
  ].join("\n");
}

/** Edits a move to $new would overwrite: tracked changes and new files. */
const LOCAL_EDITS = [
  'G status --porcelain --untracked-files=no > "$TMPD/dirty" || exit 1',
  'G diff --name-only --no-renames --diff-filter=A HEAD "$new" | while IFS= read -r f; do [ -e "$dir/$f" ] && printf \'?? %s\\n\' "$f"; done >> "$TMPD/dirty"',
].join("\n");

export function previewScript(
  location: GitLocation,
  repo: RepoUrl,
  auth: GitAuth | null,
  branch: string,
  composePath: string,
): string {
  const at = (ref: string) =>
    `G show "${ref}:"${shellQuote(composePath)} 2>/dev/null | head -c ${DIFF_BYTES} | b64`;
  return [
    gitPrelude(repo, auth),
    workTree(location),
    `G fetch --quiet --depth 50 --no-tags --no-recurse-submodules -- ${shellQuote(repo.url)} ${shellQuote(branch)} || { ${errLine("fetch")}; exit 1; }`,
    "old=$(G rev-parse HEAD) && new=$(G rev-parse FETCH_HEAD) || exit 1",
    'echo "@@head $old"',
    'echo "@@new $new"',
    `echo @@log; G log -n ${LOG_LIMIT} --format='%H%x1f%an%x1f%aI%x1f%s' "$old..$new" | b64`,
    'echo @@files; G diff --name-status --no-renames "$old" "$new" | b64',
    `echo @@old; ${at("$old")}`,
    `echo @@incoming; ${at("$new")}`,
    LOCAL_EDITS,
    'echo @@dirty; b64 < "$TMPD/dirty"',
  ].join("\n");
}

export type LocalMode = "block" | "discard" | "keep";

export function applyScript(
  location: GitLocation,
  repo: RepoUrl,
  target: string,
  local: LocalMode,
  composePath: string,
): string {
  const lines = [
    gitPrelude(repo, null),
    workTree(location),
    "new=$(G rev-parse FETCH_HEAD) || exit 1",
    `[ "$new" = ${shellQuote(target)} ] || { ${errLine("changed")}; exit 1; }`,
    `G cat-file -e "$new:"${shellQuote(composePath)} 2>/dev/null || { ${errLine("nocompose")}; exit 1; }`,
    LOCAL_EDITS,
  ];
  if (local === "block") {
    lines.push(`[ -s "$TMPD/dirty" ] && { ${errLine("local")}; exit 1; }`);
  }
  if (local === "keep") {
    // Kept beside the repository until every file is back.
    lines.push(
      'keep="$gitdir/termix-keep"; rm -rf -- "$keep"; mkdir -p -- "$keep/files" || exit 1',
      'cut -c4- "$TMPD/dirty" > "$keep/list"',
      `while IFS= read -r f; do if [ -e "$dir/$f" ]; then mkdir -p -- "$keep/files/$(dirname -- "$f")" && cp -p -- "$dir/$f" "$keep/files/$f" || { ${errLine("keep")}; exit 1; }; else printf '%s\\n' "$f" >> "$keep/removed"; fi; done < "$keep/list"`,
    );
  }
  lines.push(
    `G reset --quiet --hard "$new" || { ${errLine("reset")}; exit 1; }`,
  );
  if (local === "keep") {
    lines.push(
      `while IFS= read -r f; do if [ -e "$keep/files/$f" ]; then mkdir -p -- "$dir/$(dirname -- "$f")" && cp -p -- "$keep/files/$f" "$dir/$f" || { ${errLine("keep")}; exit 1; }; fi; done < "$keep/list"`,
      '[ -f "$keep/removed" ] && while IFS= read -r f; do rm -f -- "$dir/$f"; done < "$keep/removed"',
      'rm -rf -- "$keep"',
    );
  }
  lines.push('echo "@@head $(G rev-parse HEAD)"');
  return lines.join("\n");
}

export function remoteHeadScript(
  repo: RepoUrl,
  auth: GitAuth | null,
  branch: string,
): string {
  return [
    gitPrelude(repo, auth),
    `out=$(g ls-remote -- ${shellQuote(repo.url)} ${shellQuote(`refs/heads/${branch}`)}) || { ${errLine("fetch")}; exit 1; }`,
    'echo "@@new $(printf \'%s\' "$out" | cut -c1-40)"',
  ].join("\n");
}

/** The values and base64 blocks a script printed under `@@name` lines. */
function parseSections(stdout: string): Map<string, string> {
  const sections = new Map<string, string>();
  const lines = stdout.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const match = /^@@([a-z]+)(?: (.*))?$/.exec(lines[i]);
    if (!match) continue;
    const [, name, value] = match;
    if (value !== undefined) sections.set(name, value.trim());
    else {
      const body = lines[i + 1] ?? "";
      sections.set(name, Buffer.from(body, "base64").toString("utf8"));
      i++;
    }
  }
  return sections;
}

/** `git status --porcelain` or `diff --name-status` lines. */
export function parseChanges(text: string): GitChange[] {
  return text
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const tab = line.indexOf("\t");
      return tab > 0
        ? { status: line.slice(0, tab).trim(), path: line.slice(tab + 1) }
        : { status: line.slice(0, 2).trim(), path: line.slice(3) };
    });
}

function parseLog(text: string): GitCommit[] {
  return text
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [id, author, date, subject] = line.split("\x1f");
      return { id, author, date, subject: subject ?? "" };
    });
}

interface ScriptResult {
  code: number;
  stdout: string;
  stderr: string;
}

function exec(client: Client, script: string): Promise<ScriptResult> {
  const { command, stdin } = posixScript(script);
  return new Promise((resolve, reject) => {
    client.exec(command, (err, stream) => {
      if (err) return reject(err);
      let stdout = "";
      let stderr = "";
      const timer = setTimeout(() => {
        stderr += "\nGit took too long";
        stream.close();
      }, TIMEOUT_MS);
      const tooMuch = () => {
        if (stdout.length + stderr.length <= MAX_OUTPUT_BYTES) return;
        reject(new GitError("Git printed too much"));
        stream.close();
      };
      stream.on("data", (data: Buffer) => {
        stdout += data.toString();
        tooMuch();
      });
      stream.stderr.on("data", (data: Buffer) => {
        stderr += data.toString();
        tooMuch();
      });
      stream.on("close", (code: number | null) => {
        clearTimeout(timer);
        resolve({ code: code ?? 1, stdout, stderr });
      });
      stream.on("error", (error: Error) => {
        clearTimeout(timer);
        reject(error);
      });
      stream.end(stdin);
    });
  });
}

const tail = (text: string) =>
  text.trim().split("\n").slice(-6).join("\n").slice(-1500);

/** The error a failed script reports, in words. */
export function gitFailure(result: ScriptResult): Error {
  const reason = scriptError(result.stdout);
  const detail = tail(result.stderr);
  const withDetail = (message: string) =>
    detail ? `${message}: ${detail}` : message;
  switch (reason) {
    case NO_GIT:
      return new NoGitError();
    case "exists":
      return new GitError("A stack with this name exists", "STACK_EXISTS", 409);
    case "clone":
      return new GitError(withDetail("Git could not clone the repository"));
    case "fetch":
      return new GitError(withDetail("Git could not reach the repository"));
    case "nocompose":
      return new GitInputError(
        "There is no compose file at that path in the repository",
      );
    case "changed":
      return new GitError(
        "The repository changed since you looked, check for changes again",
        "GIT_MOVED",
        409,
      );
    case "local":
      return new GitError(
        "Files were edited on the host, keep them or throw them away first",
        "GIT_LOCAL_EDITS",
        409,
      );
    case "keep":
      return new GitError(
        withDetail(
          "Could not put your edits back, they are in .git-stacks on the host",
        ),
      );
    default:
      return new GitError(reason || withDetail("Git failed"));
  }
}

/** Runs a script and returns its sections, or throws what went wrong. */
export async function runGitScript(
  client: Client,
  script: string,
): Promise<Map<string, string>> {
  const result = await exec(client, script);
  if (result.code !== 0) throw gitFailure(result);
  return parseSections(result.stdout);
}

export function previewFrom(sections: Map<string, string>): GitPreview {
  return {
    head: sections.get("head") ?? "",
    target: sections.get("new") ?? "",
    commits: parseLog(sections.get("log") ?? ""),
    files: parseChanges(sections.get("files") ?? ""),
    oldCompose: sections.get("old") ?? "",
    newCompose: sections.get("incoming") ?? "",
    localEdits: parseChanges(sections.get("dirty") ?? ""),
  };
}
