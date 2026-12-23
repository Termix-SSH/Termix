import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

/**
 * The call that registers a route, read from the source. The route files of
 * the server entry pull in the whole backend, so a test lifts one handler out.
 */
export function routeCall(file: string, route: string) {
  const full = path.resolve(__dirname, "../..", file);
  const ast = ts.createSourceFile(
    full,
    fs.readFileSync(full, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  let found: ts.CallExpression | undefined;
  const visit = (node: ts.Node) => {
    if (
      ts.isCallExpression(node) &&
      node.arguments.length > 1 &&
      node.arguments[0].getText(ast) === JSON.stringify(route)
    )
      found ??= node;
    ts.forEachChild(node, visit);
  };
  visit(ast);
  if (!found) throw new Error(`No route ${route} in ${file}`);
  return { ast, call: found };
}
