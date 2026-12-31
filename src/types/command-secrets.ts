/**
 * Which command lines hold a password, token or key.
 *
 * The server asks before it saves a line to the command history, and the old
 * entries are checked with the same rules. A line that only names a secret
 * ($TOKEN, a prompt like "mysql -p", a file) is fine: nothing in it is one.
 */

/** Nobody runs a longer line from history, and the rules stay quick. */
const MAX_LINE = 16_384;
const MAX_DEPTH = 4;
/** Stands where the shell puts in a variable or the output of a command. */
const FILLED_IN = "\u0000";

interface Word {
  text: string;
  /** Command lines inside it: a quoted script, or a $(...). */
  inner: string[];
}

interface Part {
  /** It reads what the part before it writes. */
  piped: boolean;
  words: Word[];
}

/** The end of a $(...) or ${...} that opens at `start`. */
function closing(line: string, start: number, open: string, close: string) {
  let depth = 0;
  for (let i = start; i < line.length; i++) {
    if (line[i] === open) depth++;
    else if (line[i] === close && --depth === 0) return i;
  }
  return line.length;
}

/** Reads a `$` or backtick at `at`: where it ends, and a command inside. */
function readFilledIn(
  line: string,
  at: number,
): { end: number; inner?: string; keep?: string } | null {
  if (line[at] === "`") {
    const end = line.indexOf("`", at + 1);
    if (end < 0) return null;
    return { end: end + 1, inner: line.slice(at + 1, end) };
  }
  const next = line[at + 1];
  if (next === "(") {
    const end = closing(line, at + 1, "(", ")");
    return { end: end + 1, inner: line.slice(at + 2, end) };
  }
  if (next === "{") {
    const end = closing(line, at + 1, "{", "}");
    // ${NAME:-text} carries its text along.
    const fallback = /^[^:]*:?[-=+](.*)$/s.exec(line.slice(at + 2, end));
    return { end: end + 1, keep: fallback?.[1] };
  }
  const name = /^\$(?:env:\w+|[A-Za-z_]\w*|[0-9@*#?!$-])/i.exec(
    line.slice(at, at + 200),
  );
  if (!name) return null;
  const end = at + name[0].length;
  // PowerShell: $env:NAME = 'value'
  const sets =
    /^\$env:/i.test(name[0]) && /^\s*=/.test(line.slice(end, end + 9));
  return { end, keep: sets ? name[0].slice(5) : undefined };
}

/** Splits a line the way a shell would, close enough to find the values. */
function readLine(line: string): Part[] {
  const parts: Part[] = [{ piped: false, words: [] }];
  let word: Word | null = null;
  const add = (text: string) => {
    word ??= { text: "", inner: [] };
    word.text += text;
  };
  const endWord = () => {
    if (word) parts[parts.length - 1].words.push(word);
    word = null;
  };
  let i = 0;
  const fillIn = (): boolean => {
    const read = readFilledIn(line, i);
    if (!read) return false;
    add(read.keep ?? FILLED_IN);
    if (read.inner) word!.inner.push(read.inner);
    i = read.end;
    return true;
  };

  while (i < line.length) {
    const char = line[i];
    if (char === "'") {
      const end = line.indexOf("'", i + 1);
      const text = line.slice(i + 1, end < 0 ? undefined : end);
      add(text);
      if (/\s/.test(text)) word!.inner.push(text);
      i = end < 0 ? line.length : end + 1;
    } else if (char === '"') {
      i++;
      add("");
      const from = word!.text.length;
      while (i < line.length && line[i] !== '"') {
        if (line[i] === "\\" && i + 1 < line.length) {
          add(line[i + 1]);
          i += 2;
        } else if (!((line[i] === "$" || line[i] === "`") && fillIn())) {
          add(line[i]);
          i++;
        }
      }
      i++;
      const text = word!.text.slice(from);
      if (/\s/.test(text)) word!.inner.push(text);
    } else if (char === "\\" && i + 1 < line.length) {
      add(line[i + 1]);
      i += 2;
    } else if ((char === "$" || char === "`") && fillIn()) {
      // Taken.
    } else if (/\s/.test(char)) {
      endWord();
      i++;
    } else if (char === "|" || char === ";" || char === "&") {
      // "&" inside a word is a web address without quotes.
      endWord();
      const twice = line[i + 1] === char;
      parts.push({ piped: char === "|" && !twice, words: [] });
      i += twice ? 2 : 1;
    } else if (line.startsWith("<<<", i)) {
      endWord();
      add("<<<");
      endWord();
      i += 3;
    } else {
      add(char);
      i++;
    }
  }
  endWord();
  return parts;
}

const NO_VALUE =
  /^(?:true|false|yes|no|on|off|null|none|nil|undefined|stdin|prompt|ask|-|x{3,}|\*+|\.{3,}|<[^>]*>|\{\{.*\}\}|%\w+%|(?:env|file|fd):.*)$/i;
const FILE_PATH =
  /^(?:~|\.{1,2}|\/(?:run|etc|home|var|tmp|root|opt|usr|mnt|srv|dev|proc))\/[\w./@-]*$/;

/** A real value is written there, not a variable, a file or a placeholder. */
function isValue(text: string | undefined): boolean {
  if (!text) return false;
  const left = text.split(FILLED_IN).join("").trim();
  // "< file", "> file" and a pattern like "PASSWORD=.*" too.
  if (/^(?:[<>]|\.[*+])/.test(left)) return false;
  if (!/[^\s'"`:,.;=/\\(){}[\]-]/.test(left)) return false;
  return !NO_VALUE.test(left) && !FILE_PATH.test(left);
}

function looksRandom(text: string): boolean {
  return /^(?=[^\d]*\d)(?=[^A-Za-z]*[A-Za-z])[\w+=-]{16,}$/.test(text);
}

const SECRET_WORDS = new Set(
  (
    "pass passwd password passwords passphrase passcode pw pwd secret token " +
    "apikey pat psk passin passout requirepass masterauth sshpass dbpass " +
    "userpass authtoken"
  ).split(" "),
);
const KEY_KINDS = new Set(
  (
    "api access secret private encryption master signing auth account shared " +
    "storage service license app client"
  ).split(" "),
);
/** "--ask-pass" and the like take no secret. */
const NO_SECRET_OPTION = new Set(
  (
    "no without ask prompt change show reset generate require need use skip " +
    "force disable enable allow set csrf"
  ).split(" "),
);

function nameParts(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** TOKEN, db.password, --client-secret, AWS_SECRET_ACCESS_KEY and so on. */
function isSecretName(name: string): boolean {
  if (/^-*(?:OLD)?PWD$/.test(name)) return false;
  const parts = nameParts(name);
  // PASSWORD_1, PASSWORD_HASH, SECRET_KEY_BASE and --secret-string.
  while (
    parts.length > 1 &&
    /^(?:\d+|hash|base|string|value|old|new)$/.test(parts[parts.length - 1])
  ) {
    parts.pop();
  }
  const last = parts[parts.length - 1];
  const before = parts[parts.length - 2];
  if (!last || (name.startsWith("-") && NO_SECRET_OPTION.has(parts[0]))) {
    return false;
  }
  if (last === "key") return before !== undefined && KEY_KINDS.has(before);
  if (last === "auth") return parts.length > 1 || name === "_auth";
  return (
    SECRET_WORDS.has(last) ||
    /(?:password|passwd|passphrase|secret|token|apikey)$/.test(last)
  );
}

function isKeyName(name: string): boolean {
  return /key$/i.test(name) && !/public|pub_?key/i.test(name);
}

function isSecretPair(name: string, value: string): boolean {
  if (!isValue(value)) return false;
  return isSecretName(name) || (isKeyName(name) && looksRandom(value));
}

const TOKEN_SHAPES = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY/,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/,
  /\bgithub_pat_\w{20,}/,
  /\bgl(?:pat|ptt|rt|dt|soat)-[\w-]{16,}/,
  /\bxox[a-z]-[\w-]{10,}/,
  /\bxapp-[\w-]{10,}/,
  /\bsk-(?=[\w-]*\d)[\w-]{20,}/,
  /\b[spr]k_(?:live|test)_\w{10,}/,
  /\bAIza[\w-]{30,}/,
  /\bya29\.[\w-]{20,}/,
  /\beyJ[\w-]{8,}\.eyJ[\w-]{4,}/,
  /\bnpm_[A-Za-z0-9]{30,}/,
  /\bpypi-[\w-]{20,}/,
  /\bdo[opr]_v1_[a-f0-9]{20,}/,
  /\bhf_[A-Za-z0-9]{20,}/,
  /\bSG\.[\w-]{10,}\.[\w-]{10,}/,
  /\btskey-[\w-]{10,}/,
  /\bAGE-SECRET-KEY-1\w{20,}/,
  /\bhv[sb]\.[\w-]{20,}/,
  /\bshp(?:at|ss|ca|pa)_[a-f0-9]{20,}/i,
  /\bdckr_pat_[\w-]{16,}/,
  /\btmx_[a-f0-9]{32,}/,
  /hooks\.slack\.com\/services\/\w+\/\w+\/\w+/,
  /discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]{20,}/,
  /api\.telegram\.org\/bot\d+:[\w-]{20,}/,
  // A login with only a long token in it.
  /:\/\/[\w-]{24,}@/,
];

const URL_LOGIN = /[a-z][a-z0-9+.-]{0,30}:\/\/[^\s/@:'"]*:([^\s/@'"]+)@/gi;
const AUTH_HEADER =
  /\bauthorization['"]?\s*[:=]\s*['"]?(?:(?:bearer|basic|token|apikey|digest|negotiate|key)\s+)?([^\s'"]+)/gi;
const BEARER = /\bbearer\s+([\w.~+/=\u0000-]{8,})/gi;
const HEADER = /(?:^|['"\s])([A-Za-z][\w-]*):\s+([^\s'"]+)/g;
const COOKIE = /^\s*(?:set-)?cookie:\s*\S+=(\S{8,})/i;
const JSON_PAIR = /["']([\w.-]+)["']\s*:\s*["']([^"']+)["']/g;
const PAIR = /(?:^|[\s,;&?{('":/])([\w.-]+)\s?=\s?([^\s,;&'"})]+)/g;
const SQL_PASSWORD =
  /\b(?:identified\s+(?:with\s+\S+\s+)?by|password)\s*=?\s*(['"])([^'"]+)\1/gi;

/** Rules that look at a piece of text, whatever command it belongs to. */
function textHasSecret(text: string): boolean {
  if (TOKEN_SHAPES.some((shape) => shape.test(text))) return true;
  const some = (pattern: RegExp, test: (match: RegExpMatchArray) => boolean) =>
    [...text.matchAll(pattern)].some(test);
  return (
    some(URL_LOGIN, (m) => isValue(m[1])) ||
    some(AUTH_HEADER, (m) => isValue(m[1])) ||
    some(BEARER, (m) => isValue(m[1]) && /\d/.test(m[1])) ||
    some(HEADER, (m) => /-/.test(m[1]) && isSecretPair(m[1], m[2])) ||
    some(JSON_PAIR, (m) => isSecretPair(m[1], m[2])) ||
    some(PAIR, (m) => {
      // --from-literal=password=x and -var=token=x
      const nested = /^([\w.-]+)=(.+)$/.exec(m[2]);
      // hasSecretOption() reads the options.
      if (!m[1].startsWith("-") && isSecretPair(m[1], m[2])) return true;
      return nested !== null && isSecretPair(nested[1], nested[2]);
    }) ||
    some(SQL_PASSWORD, (m) => isValue(m[2])) ||
    isValue(COOKIE.exec(text)?.[1])
  );
}

/** A password or a line of a key, typed or pasted at a prompt by mistake. */
function isLoneSecret(line: string): boolean {
  if (/\s/.test(line) || /^[!$./~#-]/.test(line)) return false;
  const mixed = /[a-z]/.test(line) && /[A-Z]/.test(line) && /\d/.test(line);
  if (!mixed) return false;
  if (/^[A-Za-z0-9+/]{40,}={0,2}$/.test(line)) return true;
  return line.length >= 8 && /[!@#$%^&*?]/.test(line) && !/[/=(]/.test(line);
}

const commands = (names: string) => new Set(names.split(" "));

/** An option with the secret right behind it: attached, or as the next word. */
interface ShortOption {
  tools: Set<string>;
  option: string;
  /** "mysql -p name" asks for the password, "sshpass -p x" is given it. */
  apart: boolean;
  /** Only with this word before it, like "docker login". */
  after?: string;
}

const SHORT_OPTIONS: ShortOption[] = [
  {
    tools: commands(
      "mysql mysqldump mysqladmin mysqlimport mysqlcheck mysqlshow mysqlsh " +
        "mariadb mariadb-dump mariadb-admin mydumper 7z 7za 7zz rar unrar",
    ),
    option: "-p",
    apart: false,
  },
  {
    tools: commands(
      "sshpass mongo mongosh mongodump mongorestore mongoexport mongoimport " +
        "useradd usermod",
    ),
    option: "-p",
    apart: true,
  },
  {
    tools: commands("docker podman nerdctl buildah helm oras az oc crane"),
    option: "-p",
    apart: true,
    after: "login",
  },
  {
    tools: commands("redis-cli valkey-cli keydb-cli"),
    option: "-a",
    apart: true,
  },
  {
    tools: commands("sqlcmd bcp zip unzip ipmitool"),
    option: "-P",
    apart: true,
  },
  {
    tools: commands(
      "ldapsearch ldapadd ldapmodify ldapdelete ldappasswd ldapwhoami",
    ),
    option: "-w",
    apart: true,
  },
  { tools: commands("ldappasswd"), option: "-s", apart: true },
  { tools: commands("openssl"), option: "-k", apart: true, after: "enc" },
  { tools: commands("openssl"), option: "-K", apart: true, after: "enc" },
  { tools: commands("ssh-keygen"), option: "-N", apart: true },
  { tools: commands("ssh-keygen"), option: "-P", apart: true },
];

/** Tools that take "name:password" after one of these. */
const LOGIN_OPTIONS: Array<[Set<string>, RegExp, string]> = [
  [commands("curl"), /^(?:-[a-zA-Z#]*[uU]|--user|--proxy-user)$/, ":"],
  [commands("http https xh"), /^(?:-a|--auth)$/, ":"],
  [commands("smbclient smbcacls rpcclient smbget net"), /^(?:-U|--user)$/, "%"],
];

/** Tools where --secret is the name of a stored one. */
const NAMES_SECRETS = commands(
  "docker podman buildah nerdctl kubectl gcloud docker-compose",
);

const base = (word: string) =>
  word.replace(/^.*[/\\]/, "").replace(/\.exe$/i, "");

function hasSecretOption(words: string[]): boolean {
  return words.some((word, i) => {
    if (!/^-{1,2}[A-Za-z]/.test(word)) return false;
    const at = word.indexOf("=");
    const name = at < 0 ? word : word.slice(0, at);
    // One letter options are looked up per tool.
    if (!/^-{1,2}[A-Za-z][\w.-]+$/.test(name) || !isSecretName(name)) {
      return false;
    }
    if (
      /^--?secret$/.test(name) &&
      words.slice(0, i).some((before) => NAMES_SECRETS.has(base(before)))
    ) {
      return false;
    }
    const value = at < 0 ? words[i + 1] : word.slice(at + 1);
    return !(at < 0 && value?.startsWith("-")) && isValue(value);
  });
}

function toolHasSecret(tool: string, args: string[]): boolean {
  for (const rule of SHORT_OPTIONS) {
    if (!rule.tools.has(tool)) continue;
    const from = rule.after ? args.indexOf(rule.after) + 1 : 0;
    if (rule.after && from === 0) continue;
    for (let i = from; i < args.length; i++) {
      const attached = args[i].startsWith(rule.option)
        ? args[i].slice(rule.option.length)
        : null;
      if (attached === null) continue;
      if (attached ? isValue(attached) : rule.apart && isValue(args[i + 1])) {
        return true;
      }
    }
  }

  for (const [tools, option, between] of LOGIN_OPTIONS) {
    if (!tools.has(tool)) continue;
    const found = args.some((arg, i) => {
      const equals = arg.indexOf("=");
      const value =
        arg.startsWith("--") && equals > 0 && option.test(arg.slice(0, equals))
          ? arg.slice(equals + 1)
          : option.test(arg)
            ? args[i + 1]
            : /^-[uUa][^:%]+[:%]/.test(arg)
              ? arg.slice(2)
              : undefined;
      const at = value?.indexOf(between) ?? -1;
      return at >= 0 && isValue(value!.slice(at + 1));
    });
    if (found) return true;
  }

  const plain = args.filter((arg) => !arg.startsWith("-"));
  switch (tool) {
    case "htpasswd":
      return args.some((arg) => /^-[a-zA-Z]*b/.test(arg)) && plain.length > 1;
    case "openssl":
      return plain[0] === "passwd" && isValue(plain[1]);
    case "mkpasswd":
      return args.some(
        (arg, i) =>
          !arg.startsWith("-") && !/^-[mSR]$/.test(args[i - 1]) && isValue(arg),
      );
    case "wpa_passphrase":
      return isValue(plain[1]);
    case "nmcli": {
      const at = args.indexOf("password");
      return at >= 0 && isValue(args[at + 1]);
    }
    case "rabbitmqctl":
      return (
        /^(?:add_user|change_password|authenticate_user)$/.test(plain[0]) &&
        isValue(plain[2])
      );
    case "net":
      return (
        plain[0]?.toLowerCase() === "user" &&
        !!plain[2] &&
        !/^[/*]/.test(plain[2]) &&
        isValue(plain[2])
      );
    case "redis-cli":
    case "valkey-cli": {
      const at = args.findIndex((arg) => /^auth$/i.test(arg));
      return at >= 0 && isValue(args[at + 1]);
    }
    case "gh": {
      const at = args.findIndex((arg) => /^(?:-b|--body)$/.test(arg));
      return (
        plain[0] === "secret" &&
        plain[1] === "set" &&
        ((at >= 0 && isValue(args[at + 1])) ||
          args.some((arg) => isValue(/^--body=(.+)$/.exec(arg)?.[1])))
      );
    }
    case "vault":
      return (
        (plain[0] === "login" && plain[1] !== undefined && isLogin(plain[1])) ||
        (/^(?:write|put)$/.test(plain[plain[0] === "kv" ? 1 : 0] ?? "") &&
          args.some((arg) => isValue(/^[\w.-]+=(.+)$/.exec(arg)?.[1])))
      );
    case "xfreerdp":
    case "xfreerdp3":
    case "wfreerdp":
    case "cmdkey":
      return args.some((arg) =>
        isValue(/^\/(?:p|pass|password|gp):(.+)$/i.exec(arg)?.[1]),
      );
    default:
      return false;
  }
}

const isLogin = (arg: string) => isValue(arg) && !arg.includes("=");

/** "config set db.password x", "git config http.token x". */
function setsSecret(words: string[]): boolean {
  const at = words.findIndex((word) => /^(?:set|config)$/i.test(word));
  if (at < 0) return false;
  return words.some(
    (word, i) =>
      i > at &&
      !word.startsWith("-") &&
      !word.includes("=") &&
      isSecretName(word.replace(/^.*:/, "")) &&
      !words[i + 1]?.startsWith("-") &&
      isValue(words[i + 1]),
  );
}

function readsPassword(words: string[]): boolean {
  const sudo = words.findIndex((word) => base(word) === "sudo");
  return (
    words.some(
      (word, i) =>
        /^(?:--password-stdin|--pass(?:word|phrase)?-fd|--stdin)$/.test(word) ||
        /^--passphrase-fd=/.test(word) ||
        (/^(?:chpasswd|kinit)$/.test(base(word)) && i < 4) ||
        (base(word) === "cryptsetup" && i < 4),
    ) ||
    (sudo >= 0 && /^-[a-zA-Z]*S/.test(words[sudo + 1] ?? "")) ||
    /\bsecret create\b/.test(words.join(" "))
  );
}

function feedsPassword(parts: Part[]): boolean {
  return parts.some((part, i) => {
    const words = part.words.map((word) => word.text);
    const here = words.indexOf("<<<");
    if (here >= 0 && isValue(words[here + 1]) && readsPassword(words)) {
      return true;
    }
    const next = parts[i + 1];
    if (!next?.piped || !/^(?:echo|printf)$/.test(base(words[0] ?? ""))) {
      return false;
    }
    return (
      words.slice(1).some((word) => !/^-[neE]+$/.test(word) && isValue(word)) &&
      readsPassword(next.words.map((word) => word.text))
    );
  });
}

/** The words that are only a message, like the text of a commit. */
function isMessage(words: string[], i: number): boolean {
  return (
    base(words[0] ?? "") === "git" &&
    /^(?:-[a-z]*m|--message)$/.test(words[i - 1] ?? "")
  );
}

function hasSecret(line: string, depth: number): boolean {
  const parts = readLine(line);
  if (TOKEN_SHAPES.some((shape) => shape.test(line))) return true;
  // Typed at a database prompt, where the quotes are part of the line.
  const first = parts[0].words[0]?.text ?? "";
  if (
    /^(?:create|alter|set|grant)$/i.test(first) &&
    [...line.matchAll(SQL_PASSWORD)].some((m) => isValue(m[2]))
  ) {
    return true;
  }
  if (feedsPassword(parts)) return true;
  return parts.some((part) => {
    const words = part.words.map((word) => word.text);
    if (hasSecretOption(words) || setsSecret(words)) return true;
    if (
      words.some((word, i) => toolHasSecret(base(word), words.slice(i + 1)))
    ) {
      return true;
    }
    const text = words.filter((_word, i) => !isMessage(words, i)).join(" ");
    if (textHasSecret(text)) return true;
    return part.words.some((word, i) => {
      if (isMessage(words, i)) return false;
      if (/^pass:/.test(word.text) && isValue(word.text.slice(5))) return true;
      return (
        depth < MAX_DEPTH &&
        word.inner.some((inner) => hasSecret(inner, depth + 1))
      );
    });
  });
}

/** Whether a command line holds a password, token or key. */
export function looksLikeSecret(line: string): boolean {
  const text = line.trim();
  return isLoneSecret(text) || hasSecret(text, 0);
}

/** Why a typed line stays out of the history, or null when it is kept. */
export function historySkipReason(
  line: string,
): "space" | "secret" | "long" | null {
  if (/^\s/.test(line)) return "space";
  if (line.length > MAX_LINE) return "long";
  return looksLikeSecret(line) ? "secret" : null;
}
