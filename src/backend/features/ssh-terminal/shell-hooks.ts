import type { Client, ClientChannel } from "ssh2";
import { collectExec } from "../shared/exec.js";

const PROBE_WAIT_MS = 5_000;

/**
 * The small hooks that make a shell say where its commands start and end
 * (OSC 133) and which folder it is in (OSC 7, or OSC 9;9 on Windows). They
 * live in the running shell only: nothing is written to the server's files,
 * and prompts are left as they are.
 */

export type HookShell = "bash" | "zsh" | "fish" | "powershell";

/**
 * Run over an exec channel to learn the login shell before anything is typed.
 * bash, zsh, fish and PowerShell fill in their own part. Everything else
 * (cmd, a router, a restricted shell) answers something we don't know, and
 * is left alone.
 */
export const PROBE_COMMAND =
  'echo "tmxsh/$BASH_VERSION/$ZSH_VERSION/$FISH_VERSION/$PSEdition/"';

const PROBE_ANSWER =
  /tmxsh\/(\d[^/\r\n]*)?\/(\d[^/\r\n]*)?\/(\d[^/\r\n]*)?\/(Core|Desktop)?\//;

export interface ProbedShell {
  shell: HookShell;
  /** The PowerShell program to start: pwsh, or Windows PowerShell. */
  program?: "pwsh" | "powershell";
}

export function readProbe(output: string): ProbedShell | null {
  const found = PROBE_ANSWER.exec(output);
  if (!found) return null;
  if (found[1]) return { shell: "bash" };
  if (found[2]) return { shell: "zsh" };
  if (found[3]) return { shell: "fish" };
  if (found[4] === "Core") return { shell: "powershell", program: "pwsh" };
  if (found[4]) return { shell: "powershell", program: "powershell" };
  return null;
}

// The bodies below are typed inside single quotes, so they hold no single
// quote, and a "!" only before a space or "=", since shells expand others. "file:/""/" keeps
// zsh's url-quote-magic from seeing an address.
const FOLDER = (host: string) =>
  String.raw`case $PWD in *[[:cntrl:]]*) ;; *) printf "\033]7;file:/""/%s%s\007" "${host}" "` +
  "${PWD//[%]/%25}" +
  String.raw`";; esac`;

const BASH = [
  // A hardened server can lock PROMPT_COMMAND; then nothing is set up.
  "if (PROMPT_COMMAND=) 2>/dev/null; then",
  String.raw`__tmx_o() { ${FOLDER("$HOSTNAME")}; printf "\033]133;A\007"; __tmx_a=1; };`,
  "__tmx_v=$((BASH_VERSINFO[0]*100+BASH_VERSINFO[1]));",
  // From 5.1 every entry of the array sees the command's own exit code.
  "if [ $__tmx_v -ge 501 ]; then",
  String.raw`__tmx_p() { printf "\033]133;D;%s\007" $?; __tmx_o; };`,
  "PROMPT_COMMAND+=(__tmx_p);",
  "else",
  "__tmx_c=$PROMPT_COMMAND; __tmx_r() { return $1; };",
  String.raw`__tmx_p() { local __tmx_s=$?; printf "\033]133;D;%s\007" $__tmx_s; __tmx_r $__tmx_s; eval "$__tmx_c"; __tmx_o; };`,
  "PROMPT_COMMAND=__tmx_p;",
  "fi;",
  "if [ $__tmx_v -ge 404 ]; then",
  String.raw`PS0="$PS0\e]133;C\a"; __tmx_n="` + "${PS1@P}" + '";',
  "else",
  // No PS0 before 4.4. A debug trap somebody else set stays.
  String.raw`__tmx_d() { if [ -n "$__tmx_a" ] && [ -z "$COMP_LINE" ] && [ "$1" != __tmx_p ]; then __tmx_a=; printf "\033]133;C\007"; fi; };`,
  `if [ -z "$(trap -p DEBUG)" ]; then trap "__tmx_d \\"\\$BASH_COMMAND\\"" DEBUG; fi;`,
  String.raw`__tmx_n=$(printf "%b_" "$PS1");`,
  "fi;",
  '__tmx_n=$(printf %s "$__tmx_n" | wc -l);',
  "fi;",
  "__tmx_h=$(history 1);",
  'case $__tmx_h in *__tmx_p*) __tmx_h=${__tmx_h#"${__tmx_h%%[0-9]*}"}; history -d "${__tmx_h%%[^0-9]*}";; esac;',
  "unset __tmx_h",
].join(" ");

const ZSH = [
  String.raw`__tmx_p() { printf "\033]133;D;%s\007" $?; ${FOLDER("$HOST")}; printf "\033]133;A\007"; };`,
  String.raw`__tmx_x() { printf "\033]133;C\007"; };`,
  "typeset -ga precmd_functions preexec_functions;",
  "precmd_functions+=(__tmx_p); preexec_functions+=(__tmx_x);",
  '__tmx_n=$(print -nrP -- "$PROMPT" | wc -l);',
  // Without hist_ignore_space the line is in the history already. Shells that
  // share their history also wrote it to the file, so zsh writes that again
  // without it. Then the list starts over from the file.
  // With no file the list starts over empty.
  "if [[ ! -o hist_ignore_space ]]; then __tmx_h=$HISTFILE; HISTFILE=;",
  'if [[ -n $__tmx_h ]] && [[ -o share_history || -o inc_append_history || -o inc_append_history_time ]]; then __tmx_w() { setopt local_options no_hist_ignore_all_dups; local HISTORY_IGNORE="*__tmx_p*"; fc -ap "$__tmx_h" 999999 999999; fc -W; }; __tmx_w; unfunction __tmx_w; fi;',
  'fc -p "$__tmx_h" $HISTSIZE $SAVEHIST; [[ -n $__tmx_h ]] || unset HISTFILE; unset __tmx_h; fi',
].join(" ");

const FISH = [
  String.raw`function __tmx_p --on-event fish_prompt; string match -qr "[[:cntrl:]]" -- "$PWD"; or printf "\033]7;file:/""/%s%s\007" (hostname) (string replace -a % %25 -- "$PWD"); printf "\033]133;A\007"; end;`,
  String.raw`function __tmx_x --on-event fish_preexec; printf "\033]133;C\007"; end;`,
  String.raw`function __tmx_d --on-event fish_postexec; printf "\033]133;D;%s\007" $status; end;`,
  "set -g __tmx_n (fish_prompt | wc -l)",
].join(" ");

const POWERSHELL = String.raw`
$global:__tmxPrompt = $function:prompt
$global:__tmxLast = -1
$global:__tmxWindows = $PSVersionTable.PSEdition -ne 'Core' -or $IsWindows
function global:prompt {
  $ok = $?; $code = $global:LASTEXITCODE
  $e = [char]27; $b = [char]7; $out = ''
  $last = Get-History -Count 1
  if ($last -and $last.Id -ne $global:__tmxLast) {
    $global:__tmxLast = $last.Id
    $exit = if ($ok) { 0 } elseif ($code) { $code } else { 1 }
    $out += "$e]133;D;$exit$b"
  }
  if ($PWD.Provider.Name -eq 'FileSystem' -and $PWD.ProviderPath -notmatch '[\x00-\x1f\x7f]') {
    if ($global:__tmxWindows) { $out += "$e]9;9;$($PWD.ProviderPath)$b" }
    else { $out += "$e]7;file://$([Environment]::MachineName)$($PWD.ProviderPath.Replace('%', '%25'))$b" }
  }
  $out += "$e]133;A$b"
  if (-not $ok) { Write-Error 'failed' -ErrorAction Ignore }
  $text = & $global:__tmxPrompt
  $global:LASTEXITCODE = $code
  "$out$text"
}
if (Test-Path Function:\PSConsoleHostReadLine) {
  $global:__tmxRead = $function:PSConsoleHostReadLine
  function global:PSConsoleHostReadLine {
    $line = & $global:__tmxRead
    if ("$line".Trim()) { [Console]::Write("$([char]27)]133;C$([char]7)") }
    $line
  }
}
`;

const BODIES = { bash: BASH, zsh: ZSH, fish: FISH };
const GUARDS = {
  bash: "$BASH_VERSION",
  zsh: "$ZSH_VERSION",
  fish: "$FISH_VERSION",
};

export type TypedShell = keyof typeof BODIES;

/**
 * The line typed at the prompt. It is written so bash, zsh and fish all read
 * it, since the shell at the prompt may not be the login shell. It ends with
 * a mark that says which shell answered and how many lines its prompt has.
 */
export function typedHook(shell: TypedShell, nonce: string): string {
  return (
    ` test -n "${GUARDS[shell]}" && eval '${BODIES[shell]}'; ` +
    String.raw`printf "\033]633;tmx;${nonce};%s;%s\007" "$BASH_VERSION/$ZSH_VERSION/$FISH_VERSION" "$__tmx_n"` +
    "\r"
  );
}

/** Asks a new connection for its login shell. Null when it can't say. */
export async function probeShell(conn: Client): Promise<ProbedShell | null> {
  let channel: ClientChannel | undefined;
  let timer: NodeJS.Timeout | undefined;
  const asked = collectExec(
    (command, callback) =>
      conn.exec(command, (error, stream) => {
        channel = stream;
        callback(error ?? undefined, stream);
      }),
    PROBE_COMMAND,
    { maxStdoutBytes: 4096 },
  );
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      channel?.close();
      resolve(null);
    }, PROBE_WAIT_MS);
  });
  try {
    const result = await Promise.race([asked, late]);
    return result && readProbe(result.stdout.toString("utf8"));
  } catch {
    // The connection closed before it could be asked.
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** The hook for a shell started from its program file, like a local one. */
export function hookForProgram(file: string): HookShell | null {
  const name = file
    .replace(/^.*[\\/]/, "")
    .replace(/\.exe$/i, "")
    .toLowerCase();
  if (name === "bash" || name === "zsh" || name === "fish") return name;
  if (name === "pwsh" || name === "powershell") return "powershell";
  // The line typed for bash finds out when WSL starts another shell.
  return name === "wsl" ? "bash" : null;
}

/** Arguments that start PowerShell with the hook, with nothing typed. */
export function powershellArgs(program: "pwsh" | "powershell"): string[] {
  return [
    ...(program === "pwsh" ? ["-Login"] : []),
    "-NoLogo",
    "-NoExit",
    "-EncodedCommand",
    Buffer.from(POWERSHELL.trim(), "utf16le").toString("base64"),
  ];
}
