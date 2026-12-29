/**
 * ESLint's complexity rule with a list of the functions that were already over
 * the limit. The list (lint-limits.json) may only shrink: a new function over
 * the limit fails, a listed one that got worse fails, and a listed one that is
 * fine now fails until its line is removed.
 *
 * A line is "file > function name: complexity", with no line numbers, so two
 * branches that edit the list don't fight.
 */
import path from "node:path";
import { builtinRules } from "eslint/use-at-your-own-risk";

export const LIST = "scripts/lint-limits.json";

const core = builtinRules.get("complexity");

const keyText = (key) => key.name ?? String(key.value);

function calleeName(node) {
  if (node.type === "Identifier") return node.name;
  if (node.type === "MemberExpression") {
    return `${calleeName(node.object)}.${keyText(node.property)}`;
  }
  if (node.type === "CallExpression") return calleeName(node.callee);
  return node.type === "ThisExpression" ? "this" : "?";
}

/** The name a function, or whatever holds it, goes by. */
function declaredName(node) {
  switch (node.type) {
    case "FunctionDeclaration":
    case "FunctionExpression":
    case "ClassDeclaration":
      return node.id?.name ?? null;
    case "VariableDeclarator":
      return node.id.name ?? null;
    case "AssignmentExpression":
      return calleeName(node.left);
    case "MethodDefinition":
    case "PropertyDefinition":
    case "Property":
      return keyText(node.key);
    default:
      return null;
  }
}

/** Is this the value of what holds it, so it goes by that name? */
function isValue(node) {
  const { parent } = node;
  if (!parent || declaredName(parent) === null) return false;
  return [parent.init, parent.value, parent.right].includes(node);
}

/** What an unnamed function is for: the call or JSX prop it is handed to. */
function usedAs(node) {
  const { parent } = node;
  if (parent.callee === node) return "self-called function";
  if (parent.type === "CallExpression" || parent.type === "NewExpression") {
    const first = parent.arguments[0];
    const label = typeof first?.value === "string" ? ` ${first.value}` : "";
    return `${calleeName(parent.callee)}${label} callback`;
  }
  if (parent.type === "JSXExpressionContainer" && parent.parent.name) {
    return `${parent.parent.name.name} handler`;
  }
  return "anonymous function";
}

/** The function's name after the names of everything around it. */
export function functionName(node) {
  const names = [];
  for (let at = node; at; at = at.parent) {
    const value = isValue(at);
    const name = declaredName(at);
    if (name !== null && !value) names.unshift(name);
    else if (at === node && !value) names.unshift(usedAs(node));
  }
  return names.join(" > ");
}

/** "file > name: 30" lines for one file, as name to numbers, highest first. */
function byName(pairs) {
  const groups = new Map();
  for (const [name, value] of pairs) {
    groups.set(name, [...(groups.get(name) ?? []), value]);
  }
  for (const values of groups.values()) values.sort((a, b) => b - a);
  return groups;
}

export function parseEntry(entry) {
  const match = /^(.+?) > (.+): (\d+)$/.exec(entry);
  if (!match) return null;
  return { file: match[1], name: match[2], complexity: Number(match[3]) };
}

const complexity = {
  meta: {
    type: "suggestion",
    schema: [
      {
        type: "object",
        properties: {
          max: { type: "integer" },
          list: { type: "array", items: { type: "string" } },
        },
        required: ["max", "list"],
        additionalProperties: false,
      },
    ],
  },
  create(context) {
    const [{ max, list }] = context.options;
    const file = path
      .relative(context.cwd, context.filename)
      .replaceAll("\\", "/");
    const over = [];
    const counter = core.create(
      Object.create(context, {
        options: { value: [max] },
        report: {
          value: ({ node, loc, data }) =>
            over.push([functionName(node), { loc, value: data.complexity }]),
        },
      }),
    );

    return {
      ...counter,
      "Program:exit"(program) {
        const found = byName(over.map(([name, hit]) => [name, hit.value]));
        const listed = byName(
          list
            .map(parseEntry)
            .filter((entry) => entry?.file === file)
            .map((entry) => [entry.name, entry.complexity]),
        );
        const locOf = (name, value) =>
          over.find(([n, hit]) => n === name && hit.value === value)[1].loc;

        for (const name of new Set([...found.keys(), ...listed.keys()])) {
          const now = found.get(name) ?? [];
          const allowed = listed.get(name) ?? [];
          const label = `${file} > ${name}`;
          for (let i = 0; i < Math.max(now.length, allowed.length); i++) {
            if (now[i] === undefined) {
              context.report({
                node: program,
                loc: { line: 1, column: 0 },
                message: `"${name}" is no longer over ${max}. Remove the line "${label}: ${allowed[i]}" from ${LIST}.`,
              });
            } else if (allowed[i] === undefined) {
              context.report({
                loc: locOf(name, now[i]),
                message: `"${name}" has a complexity of ${now[i]}, the limit is ${max}. Split it. Only if it was moved or renamed, change its old line in ${LIST} to "${label}: ${now[i]}".`,
              });
            } else if (now[i] > allowed[i]) {
              context.report({
                loc: locOf(name, now[i]),
                message: `"${name}" grew from a complexity of ${allowed[i]} to ${now[i]}. Split it, or keep it at ${allowed[i]} or less.`,
              });
            }
          }
        }
      },
    };
  },
};

export default { rules: { complexity } };
