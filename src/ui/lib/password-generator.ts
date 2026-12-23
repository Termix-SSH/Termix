// Passwords made in the browser from the platform's secure random numbers.

export const DEFAULT_LENGTH = 24;
export const MIN_LENGTH = 8;
export const MAX_LENGTH = 128;
export const DEFAULT_WORDS = 6;
export const MIN_WORDS = 3;
export const MAX_WORDS = 12;

const SETS = {
  letters: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ",
  digits: "0123456789",
  symbols: "!#$%&()*+,-./:;<=>?@[]^_{|}~",
};
/** Characters that read as one another in many fonts. */
const LOOK_ALIKE = /[0Oo1lI|]/g;

export type CharacterSet = keyof typeof SETS;

export interface PasswordOptions {
  length: number;
  letters: boolean;
  digits: boolean;
  symbols: boolean;
  noLookAlikes: boolean;
}

export const DEFAULT_OPTIONS: PasswordOptions = {
  length: DEFAULT_LENGTH,
  letters: true,
  digits: true,
  symbols: true,
  noLookAlikes: false,
};

/** A number from 0 up to `below`, every one as likely as the next. */
export function randomBelow(below: number): number {
  // Values past the last whole multiple would favor the low numbers.
  const limit = Math.floor(0x1_0000_0000 / below) * below;
  const value = new Uint32Array(1);
  do {
    crypto.getRandomValues(value);
  } while (value[0] >= limit);
  return value[0] % below;
}

export function characterSets(options: PasswordOptions): string[] {
  return (["letters", "digits", "symbols"] as const)
    .filter((name) => options[name])
    .map((name) =>
      options.noLookAlikes ? SETS[name].replace(LOOK_ALIKE, "") : SETS[name],
    );
}

/** Random characters with at least one from every chosen set. */
export function generatePassword(options: PasswordOptions): string {
  const sets = characterSets(options);
  if (!sets.length) return "";
  const all = sets.join("");
  const length = Math.min(
    MAX_LENGTH,
    Math.max(MIN_LENGTH, Math.trunc(options.length) || DEFAULT_LENGTH),
  );
  // Drawing again keeps every password that qualifies equally likely.
  for (;;) {
    const password = Array.from(
      { length },
      () => all[randomBelow(all.length)],
    ).join("");
    if (sets.every((set) => [...password].some((c) => set.includes(c)))) {
      return password;
    }
  }
}

export function generatePassphrase(
  words: readonly string[],
  count: number,
): string {
  const length = Math.min(
    MAX_WORDS,
    Math.max(MIN_WORDS, Math.trunc(count) || DEFAULT_WORDS),
  );
  return Array.from({ length }, () => words[randomBelow(words.length)]).join(
    "-",
  );
}
