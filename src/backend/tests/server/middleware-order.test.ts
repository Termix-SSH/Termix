import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * The order the server entry puts middleware and routes on the app. The order
 * is security: the host guard and headers come before anything that answers,
 * cookies are cleaned before they are read, the rate limit runs before any
 * route. database.ts starts the server on import, so the source is read and
 * calls that hand the app to a register function are followed into it.
 */

const backend = path.resolve(__dirname, "../..");
const ENTRY = path.join(backend, "database/database.ts");

const parse = (file: string) =>
  ts.createSourceFile(
    file,
    fs.readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );

function importedFrom(sf: ts.SourceFile, name: string): string | null {
  for (const s of sf.statements) {
    if (!ts.isImportDeclaration(s) || !ts.isStringLiteral(s.moduleSpecifier))
      continue;
    const named = s.importClause?.namedBindings;
    if (!named || !ts.isNamedImports(named)) continue;
    if (named.elements.some((e) => e.name.text === name))
      return path.resolve(
        path.dirname(sf.fileName),
        s.moduleSpecifier.text.replace(/\.js$/, ".ts"),
      );
  }
  return null;
}

function describeArg(node: ts.Expression): string {
  if (ts.isStringLiteral(node)) return node.text;
  if (ts.isIdentifier(node)) return node.text;
  if (ts.isArrowFunction(node))
    return `inline ${node.body.getText().replace(/\s+/g, " ").slice(0, 70)}`;
  if (ts.isCallExpression(node)) return `${node.expression.getText()}(...)`;
  return node.getText().slice(0, 40);
}

function orderOf(
  sf: ts.SourceFile,
  statements: readonly ts.Statement[],
  app: string,
): string[] {
  const out: string[] = [];
  for (const statement of statements) {
    if (ts.isIfStatement(statement) && ts.isBlock(statement.thenStatement)) {
      out.push(...orderOf(sf, statement.thenStatement.statements, app));
      continue;
    }
    if (!ts.isExpressionStatement(statement)) continue;
    const call = statement.expression;
    if (!ts.isCallExpression(call)) continue;
    const callee = call.expression;
    if (
      ts.isPropertyAccessExpression(callee) &&
      callee.expression.getText() === app
    ) {
      const isRoute = !["use", "set", "disable"].includes(callee.name.text);
      const args = isRoute ? call.arguments.slice(0, -1) : call.arguments;
      out.push([callee.name.text, ...args.map(describeArg)].join(" "));
      continue;
    }
    if (
      !ts.isIdentifier(callee) ||
      call.arguments[0]?.getText() !== app ||
      callee.text === "attachPluginWebSockets"
    )
      continue;
    const file = importedFrom(sf, callee.text);
    const target = file ? parse(file) : sf;
    const fn = target.statements.find(
      (s): s is ts.FunctionDeclaration =>
        ts.isFunctionDeclaration(s) && s.name?.text === callee.text,
    );
    if (!fn?.body) throw new Error(`Cannot follow ${callee.text}`);
    out.push(
      ...orderOf(target, fn.body.statements, fn.parameters[0].name.getText()),
    );
  }
  return out;
}

const entry = parse(ENTRY);
const order = orderOf(entry, entry.statements, "app");

describe("the order of the server's middleware and routes", () => {
  it("stays as it is", () => {
    expect(order).toMatchInlineSnapshot(`
      [
        "disable x-powered-by",
        "set trust proxy loopback",
        "use embeddedHostGuard",
        "use httpsPolicyMiddleware",
        "use securityHeadersMiddleware(...)",
        "use countRequests(...)",
        "use createCompressionMiddleware(...)",
        "use createCorsMiddleware(...)",
        "use allowedAddressesGuard",
        "use inline { if (req.path.startsWith("/plugin-api/")) return next(); coreJsonPars",
        "use inline { if (req.path.startsWith("/plugin-api/")) return next(); coreUrlencod",
        "use inline { if (!req.path.startsWith("/plugin-api/")) req.body ??= {}; next(); }",
        "use normalizeCookiesMiddleware",
        "use cookieParser(...)",
        "use rateLimitMiddleware(...)",
        "use inline { res.setHeader("Cache-Control", "no-store"); next(); }",
        "use syncChangeWatcher",
        "get /health",
        "get /health/live",
        "get /health/ready",
        "get /.well-known/acme-challenge/:token",
        "get /.well-known/security.txt",
        "get /metrics",
        "get /version/openapi.json authenticateJWT",
        "get /version authenticateJWT",
        "get /version/channel authenticateJWT",
        "put /version/channel requireAdmin",
        "get /version/releases authenticateJWT",
        "get /releases/rss authenticateJWT",
        "get /encryption/status requireAdmin",
        "post /encryption/initialize requireAdmin",
        "post /encryption/regenerate-jwt requireAdmin",
        "post /encryption/regenerate requireAdmin",
        "post /encryption/rotate-key requireAdmin",
        "post /database/export authenticateJWT",
        "post /database/import authenticateJWT upload.single(...)",
        "post /database/export/preview authenticateJWT",
        "post /database/restore requireAdmin",
        "get /database/disk-space requireAdmin",
        "get /server-backup requireAdmin",
        "post /server-backup requireAdmin",
        "put /server-backup/schedule requireAdmin",
        "post /server-backup/run requireAdmin",
        "post /server-backup/:name/download requireAdmin",
        "get /server-backup/download",
        "delete /server-backup/:name requireAdmin",
        "get /server-backup/restore",
        "post /server-backup/restore/upload onlyOnNewServer",
        "put /server-backup/restore/upload/:id onlyOnNewServer express.raw(...)",
        "post /server-backup/restore onlyOnNewServer",
        "use /users userRoutes",
        "use /host hostRoutes",
        "use /credentials credentialsRoutes",
        "use /ssh-auth sshAuthRoutes",
        "use /rbac rbacRoutes",
        "use /open-tabs openTabsRoutes",
        "use /user-preferences/look lookRoutes",
        "use /user-preferences userPreferencesRoutes",
        "use /host-sidebar/preferences hostSidebarPreferencesRoutes",
        "use /credential-sidebar/preferences credentialSidebarPreferencesRoutes",
        "use /ui-preferences uiPreferencesRoutes",
        "get /audit-logs authenticateJWT",
        "get /audit-logs/actions authenticateJWT",
        "use /sync syncForwarder",
        "use /dashboard dashboardRoutes",
        "use /operations operationsRoutes",
        "use /jobs jobsRouter",
        "use /events eventsRouter",
        "use /diagnostics diagnosticsRoutes",
        "use /plugins/frame-registrations frameRegistrationRoutes",
        "use /plugins pluginRoutes",
        "use /plugin-assets createPluginAssetsRouter(...)",
        "use /plugin-api/core pluginCoreRoutes",
        "use /plugin-api router",
        "use inline { for (const plugin of listActive()) { const redirect = plugin.legacyR",
        "use express.static(...)",
        "use inline { if ( req.method === "GET" && req.accepts("html") && !req.headers.aut",
        "use finalErrorHandler",
        "get /database/migration/status authenticateJWT requireAdmin",
        "get /database/migration/history authenticateJWT requireAdmin",
      ]
    `);
  });

  it("puts the guards before the first route", () => {
    const firstRoute = order.findIndex((line) =>
      /^(get|post|put|patch|delete|all) /.test(line),
    );
    for (const guard of [
      "use embeddedHostGuard",
      "use httpsPolicyMiddleware",
      "use securityHeadersMiddleware(...)",
      "use createCorsMiddleware(...)",
      "use normalizeCookiesMiddleware",
      "use cookieParser(...)",
      "use rateLimitMiddleware(...)",
    ]) {
      const at = order.indexOf(guard);
      expect(at, guard).toBeGreaterThanOrEqual(0);
      expect(at, guard).toBeLessThan(firstRoute);
    }
  });
});
