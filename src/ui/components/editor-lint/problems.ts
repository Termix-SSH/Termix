import strings from "virtual:termix-en-part/editorLint";
import { parseTree, printParseErrorCode, type ParseError } from "jsonc-parser";
import { parseAllDocuments } from "yaml";
import { addEnglishPart } from "@/i18n/add-english-part";
import type { LintKind } from "./lint-kind";

addEnglishPart("editorLint", strings);

export interface Problem {
  from: number;
  to: number;
  line: number;
  /** A key under editorLint, when the words are ours. */
  key?: string;
  /** The parser's own words otherwise. */
  text: string;
}

/** Bigger files are not checked, so typing stays quick. */
const MAX_LENGTH = 2 * 1024 * 1024;
const MAX_PROBLEMS = 20;

/** Helm, Jinja and Go templates are not YAML until they are rendered. */
const TEMPLATE = /^\s*\{%|^\s*\{\{|\{\{-?\s*[.$]/m;

function lineAt(source: string, offset: number): number {
  let line = 1;
  for (let at = source.indexOf("\n"); at !== -1 && at < offset; line += 1)
    at = source.indexOf("\n", at + 1);
  return line;
}

function problem(
  source: string,
  from: number,
  to: number,
  text: string,
  key?: string,
): Problem {
  const start = Math.max(0, Math.min(from, source.length));
  return {
    from: start,
    to: Math.max(start, Math.min(to, source.length)),
    line: lineAt(source, start),
    text,
    key,
  };
}

function jsonProblems(source: string, comments: boolean): Problem[] {
  // A byte order mark is not a mistake. A space keeps every offset.
  const text = source.startsWith("\uFEFF") ? ` ${source.slice(1)}` : source;
  const errors: ParseError[] = [];
  parseTree(text, errors, {
    disallowComments: !comments,
    allowTrailingComma: comments,
    allowEmptyContent: true,
  });
  return errors.slice(0, MAX_PROBLEMS).map((error) => {
    const code = printParseErrorCode(error.error);
    return problem(
      source,
      error.offset,
      error.offset + error.length,
      code,
      `json.${code}`,
    );
  });
}

function yamlProblems(source: string): Problem[] {
  if (TEMPLATE.test(source)) return [];
  // Unknown tags are warnings, which are left alone.
  const documents = parseAllDocuments(source, {
    prettyErrors: false,
    merge: true,
  });
  if (!Array.isArray(documents)) return [];
  return documents
    .flatMap((document) => document.errors)
    .slice(0, MAX_PROBLEMS)
    .map((error) =>
      problem(source, error.pos[0], error.pos[1], error.message.split("\n")[0]),
    );
}

/** The mistakes in a file, first one first. */
export function findProblems(kind: LintKind, source: string): Problem[] {
  if (source.length > MAX_LENGTH) return [];
  return kind === "yaml"
    ? yamlProblems(source)
    : jsonProblems(source, kind === "jsonc");
}
