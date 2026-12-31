import { shellQuote } from "@/types/shell-quote";

const PLAIN_NAME = /^[\p{L}\p{N}._+@%=:,-]+$/u;

/** The line that runs a file from its own folder. */
export function runCommand(fileName: string): string {
  const path = `./${fileName}`;
  return PLAIN_NAME.test(fileName) ? path : shellQuote(path);
}
